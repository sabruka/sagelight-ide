import { z } from 'zod';
import { itemId, type IntakeItem, type IsoDate } from '@shared/domain';
import { fingerprint } from '../../domain/fingerprint';
import type { SlackMetadata } from '../../domain/metadata';
import type { ItemSource, PullRequestReviewLookup, PullRequestReviewState } from '../../domain/ports';
import { localDate, runValidated, scout, type ClaudeSourceDeps } from './structured';

/** A Slack message ts, as Slack writes it. */
export const SLACK_TS = /^\d{10}\.\d{6}$/;
/** A channel, group or DM id, as Slack writes it. */
export const SLACK_CHANNEL_ID = /^[CDG][A-Z0-9]{6,}$/;
const LOOKBACK_DAYS = 7;
// One live run over #gg-devs, reading its threads for review requests, took 38 turns; reading the threads the owner
// posted in too costs more. Running out fails the whole source.
const MAX_TURNS = 80;
/** The scout leaves out what it scores below this; Settings → Slack's threshold hides more without a new run. */
export const MIN_REPORTED_CERTAINTY = 25;

const messageSchema = z.object({
  channelId: z
    .string()
    .regex(SLACK_CHANNEL_ID)
    .describe('The channel id exactly as Slack returns it, e.g. C0123ABCD, or D… for a DM'),
  ts: z.string().regex(SLACK_TS).describe('The message ts exactly as Slack returns it, e.g. 1765000000.123456'),
  threadTs: z
    .string()
    .regex(SLACK_TS)
    .nullable()
    .describe("The thread parent's ts when the message is a thread reply, else null"),
  channelName: z.string().min(1).describe('#channel-name, or the other person’s name for a DM'),
  isDm: z.boolean(),
  sender: z.string().min(1).describe('Display name of the person who wrote the message'),
  ask: z.string().min(1).describe('One line: what they need from the owner'),
  context: z.string().describe('One or two sentences of context, or an empty string'),
  replyCount: z.number().int().min(0),
  onCall: z.boolean().describe('True when the message was posted in one of the on-call channels'),
  mention: z.boolean().describe('True when the message @mentions the owner'),
  reviewRequest: z
    .boolean()
    .describe('True when the message asks for a review of a PR, doc, spike or design, as the request describes'),
  prUrl: z
    .string()
    .nullable()
    .describe(
      'For a review request: the GitHub pull request it asks to review, as https://github.com/<owner>/<repo>/pull/<number>, from the link in the message or its thread; null when it links none',
    ),
  ownerInThread: z.boolean().describe('True when the owner posted in this message’s thread before this message'),
  answeredByOthers: z
    .boolean()
    .describe(
      'True when someone other than the owner and the sender replied after this message in its thread, or reacted to it',
    ),
  certainty: z
    .number()
    .int()
    .min(0)
    .max(100)
    .describe('0 to 100: how sure you are that this message needs the owner, by the anchors in your instructions'),
  certaintyReason: z.string().min(1).describe('One line: why that certainty'),
});

type Message = z.infer<typeof messageSchema>;
/** A message to build an item from; the intake assistant's adds carry no certainty. */
export type SlackMessage = Omit<Message, 'certainty' | 'certaintyReason' | 'prUrl'> &
  Partial<Pick<Message, 'certainty' | 'certaintyReason' | 'prUrl'>>;

/** A GitHub PR link, cut to its number: `/files` or `#discussion…` after it does not matter. */
const GITHUB_PR = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/i;

/**
 * Whether a review request still waits on the owner, by what GitHub says of its PR. People approve and merge on GitHub
 * without answering in Slack, so a request can look unanswered for days after the PR merged. It goes when the PR is
 * merged or closed; when the owner already reviewed it, unless GitHub asks the owner again; and when a person approved
 * it and neither GitHub nor the message asks the owner by name. GitHub not knowing (null) keeps it.
 */
export function stillWaiting(message: Pick<Message, 'isDm' | 'mention'>, pr: PullRequestReviewState | null): boolean {
  if (pr === null) return true;
  if (!pr.open) return false;
  if (pr.reviewedByOwner && !pr.ownerRequested) return false;
  return !pr.approved || pr.ownerRequested || message.isDm || message.mention;
}

const outputSchema = z
  .object({
    workspaceUrl: z
      .string()
      .regex(/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.slack\.com\/?$/i)
      .nullable()
      .describe('The workspace URL from the message permalinks, e.g. https://example.slack.com; null when none'),
    messages: z.array(messageSchema),
  })
  .refine((output) => output.messages.length === 0 || output.workspaceUrl !== null, {
    message: 'workspaceUrl is required when there are messages',
    path: ['workspaceUrl'],
  });

/** One message read again on its own, with its thread. */
const oneSchema = z.object({
  found: z.boolean().describe('False when Slack cannot find the message (deleted, or no access)'),
  ownerAnswered: z
    .boolean()
    .describe(
      'True when the owner replied after the message, in its thread or in the channel after it, or reacted to it',
    ),
  replyCount: z.number().int().min(0),
  ownerInThread: z.boolean().describe('True when the owner posted in this message’s thread before this message'),
  answeredByOthers: z
    .boolean()
    .describe(
      'True when someone other than the owner and the sender replied after this message in its thread, or reacted to it',
    ),
  prUrl: z
    .string()
    .nullable()
    .describe(
      'When the message asks for a review of a GitHub pull request: its link, as https://github.com/<owner>/<repo>/pull/<number>, from the message or its thread; else null',
    ),
});

const onePrompt = (url: string, channelId: string, ts: string) =>
  `Read the Slack message ${url} (channel ${channelId}, ts ${ts}) and its thread with slack_read_thread, and nothing else. Say whether the owner has answered it since, how many replies its thread has, and who else answered. Answer with the structured output only.`;

/** The on-call part of the prompt; empty when the owner names no on-call channels. */
const onCallAsk = (channels: readonly string[], since: string) =>
  channels.length === 0
    ? 'Set "onCall" to false for every message.'
    : `Also collect on-call questions: messages posted since ${since} in ${channels.map((c) => `#${c}`).join(', ')} that nobody has answered (no reply in the thread from anyone). Read each channel from ${since} with slack_read_channel, which shows each message's thread replies; find its channel id with a search such as \`in:#${channels[0]}\`. Skip bot messages. Set "onCall" to true for every message from those channels, including ones that mention the owner, and false for the rest.`;

const SLACK_ID = /^[CG][A-Z0-9]{6,}$/;

/** `#gg-devs` for a name; an id as it is. */
const channelRef = (channel: string) => (SLACK_ID.test(channel) ? channel : `#${channel}`);

/** The review-request part of the prompt. DMs and mentions that ask for a review count with or without a channel. */
const reviewAsk = (channel: string, since: string) => {
  const flag =
    'Set "reviewRequest" to true for these, and for DMs and mentions that ask the owner for a review; false for the rest.';
  return channel === ''
    ? 'Set "reviewRequest" to true for DMs and mentions that ask the owner for a review of a PR, doc, spike or design; false for the rest. For a request to review a GitHub pull request, set "prUrl" to its link.'
    : `Also collect review requests: messages and thread replies posted since ${since} in ${channelRef(channel)} that ask for a review of a PR, doc, spike or design, were not written by the owner, and that the owner has neither answered (no reply from the owner after it in its thread) nor reacted to. Read each channel from ${since} with slack_read_channel, then read the thread of each message with replies with slack_read_thread: a request is often a reply, such as "ready for review again". Report the request itself, even when it is a reply, but only when at least one holds: it @mentions the owner, the owner posted earlier in its thread, or nobody else has answered it yet (no reply after it from anyone but the owner and the sender, and no reaction). Set "ownerInThread" and "answeredByOthers" for every message you report. For a request to review a GitHub pull request, set "prUrl" to that PR's link from the message or its thread; Sagelight checks GitHub, so report the request even when the PR may be done. ${flag}`;
};

const prompt = (today: string, since: string, onCall: readonly string[], review: string) => `Today is ${today}.

Find the Slack messages waiting on the owner: direct messages to the owner, and messages that @mention the owner, sent since ${since}, that the owner has not answered (no reply from the owner in the thread, or in the channel after the message). Set "mention" to true for a message that @mentions the owner.

Also read the threads the owner has posted in since ${since} (search for the owner's own messages, then read each thread with slack_read_thread), and collect questions there that are waiting on the owner: someone addresses the owner by name, replies to the owner, or asks something the owner is the one to answer.

${onCallAsk(onCall, since)}

${reviewAsk(review, since)}

For every message, give "certainty", 0 to 100, how sure you are that it needs the owner, scored by the anchors in your instructions, and "certaintyReason", one line on why. Leave out any message you score below ${MIN_REPORTED_CERTAINTY}.

Set "prUrl" to null for every message that is not a request to review a GitHub pull request.

Give the workspace URL from the permalinks you see. For each message give its channel id and ts exactly as Slack returns them; never invent ids. Answer with the structured output only.`;

/** `#Ask-Ops` and `ask-ops` name the same channel, and so do `C0ABC` and `c0abc`. */
const channelKey = (name: string) => name.replace(/^#/, '').toLowerCase();

/** The owner's configured channels, matched by name or id. */
const inChannels = (message: SlackMessage, channels: ReadonlySet<string>) =>
  channels.has(channelKey(message.channelName)) || channels.has(channelKey(message.channelId));

export interface Channels {
  onCall: ReadonlySet<string>;
  review: ReadonlySet<string>;
}

/**
 * A busy review channel holds far more requests than the owner can act on (38 of 40 Slack items in one live run).
 * A request that is there only because of its review channel stays when it mentions the owner, sits in a thread the
 * owner took part in, or nobody else has answered it yet. DMs, mentions and on-call questions always stay.
 */
function wanted(message: Message, channels: Channels): boolean {
  const onlyAsReviewChannelRequest =
    message.reviewRequest &&
    !message.isDm &&
    !message.mention &&
    !(message.onCall && inChannels(message, channels.onCall)) &&
    inChannels(message, channels.review);
  return !onlyAsReviewChannelRequest || message.ownerInThread || !message.answeredByOthers;
}

/** A Slack message as an Intake item. The intake assistant builds its added messages with it too. */
export function slackItem(workspaceUrl: string, message: SlackMessage, channels: Channels): IntakeItem {
  const metadata: SlackMetadata = {
    channel: message.channelName,
    channelId: message.channelId,
    sender: message.sender,
    isDm: message.isDm,
    mention: message.mention,
    replyCount: message.replyCount,
    // The model's flags only count where the owner expects them, so a stray "true" cannot pull a message into a focus:
    // on-call in an on-call channel; a review request in a review channel, a DM or a mention.
    onCall: message.onCall && inChannels(message, channels.onCall),
    reviewRequest: message.reviewRequest && (message.isDm || message.mention || inChannels(message, channels.review)),
    ...(message.certainty === undefined
      ? {}
      : { certainty: message.certainty, certaintyReason: message.certaintyReason }),
  };
  const externalId = `${message.channelId}/${message.ts}`;
  const thread =
    message.threadTs && message.threadTs !== message.ts
      ? `?thread_ts=${message.threadTs}&cid=${message.channelId}`
      : '';
  const updatedAt = new Date(Number(message.ts) * 1000).toISOString() as IsoDate;
  return {
    id: itemId('slack', externalId),
    kind: 'slack',
    sourceId: 'slack',
    externalId,
    title: `${message.sender}: ${message.ask}`,
    summary: message.context,
    url: `${workspaceUrl.replace(/\/$/, '')}/archives/${message.channelId}/p${message.ts.replace('.', '')}${thread}`,
    workspaceKey: null,
    metadata,
    updatedAt,
    fingerprint: fingerprint({ updatedAt, metadata }),
  };
}

/**
 * Unanswered DMs, @mentions, on-call channel questions, review requests and questions in threads the owner posted in,
 * from the last week, through the owner's Slack connector; each with how surely it needs the owner.
 */
export class ClaudeSlackSource implements ItemSource {
  readonly id = 'slack';

  constructor(
    private readonly deps: ClaudeSourceDeps,
    /** Asked about the PR each review request links, so a merged or already-reviewed PR's request goes. */
    private readonly pullRequests: PullRequestReviewLookup,
  ) {}

  async fetch(signal: AbortSignal): Promise<IntakeItem[]> {
    const agent = scout(this.deps.catalog, 'slack-scout');
    const now = this.deps.clock.now();
    const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000);
    const { models, onCall, reviewChannel } = this.deps.settings.get();
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: prompt(localDate(now), localDate(since), onCall.channels, reviewChannel),
        model: models.fetch,
        allowedTools: agent.tools,
        maxTurns: MAX_TURNS,
        signal,
      },
      outputSchema,
    );
    const { workspaceUrl } = output;
    if (workspaceUrl === null) return [];
    const channels = {
      onCall: new Set(onCall.channels.map(channelKey)),
      review: new Set(reviewChannel === '' ? [] : [channelKey(reviewChannel)]),
    };
    const kept = output.messages.filter(
      (message) => message.certainty >= MIN_REPORTED_CERTAINTY && wanted(message, channels),
    );
    const waiting = await Promise.all(kept.map((message) => this.waitsOnGitHub(message, signal)));
    const items = kept
      .filter((_, index) => waiting[index])
      .map((message) => slackItem(workspaceUrl, message, channels));
    return [...new Map(items.map((item) => [item.id, item])).values()];
  }

  /**
   * Reads one message again with its thread. Null once the owner answered it or Slack lost it; a review request also
   * goes when GitHub says its PR no longer waits, or, when only its review channel brought it, once others answered.
   */
  async fetchOne(item: IntakeItem, signal: AbortSignal): Promise<IntakeItem | null> {
    const [channelId, ts] = item.externalId.split('/');
    if (item.kind !== 'slack' || !SLACK_CHANNEL_ID.test(channelId ?? '') || !SLACK_TS.test(ts ?? '')) {
      throw new Error(`Not a Slack message: ${item.externalId}`);
    }
    const agent = scout(this.deps.catalog, 'slack-scout');
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: onePrompt(item.url, channelId!, ts!),
        model: this.deps.settings.get().models.fetch,
        allowedTools: agent.tools,
        maxTurns: 10,
        signal,
      },
      oneSchema,
    );
    if (!output.found || output.ownerAnswered) return null;
    const metadata = item.metadata as SlackMetadata;
    const mention = metadata.mention ?? false;
    const onlyAsReviewChannelRequest = metadata.reviewRequest && !metadata.isDm && !mention && !metadata.onCall;
    if (onlyAsReviewChannelRequest && output.answeredByOthers && !output.ownerInThread) return null;
    const url = metadata.reviewRequest ? GITHUB_PR.exec(output.prUrl ?? '')?.[0] : undefined;
    if (
      url !== undefined &&
      !stillWaiting({ isDm: metadata.isDm, mention }, await this.pullRequests.reviewState(url, signal))
    ) {
      return null;
    }
    const fresh: SlackMetadata = { ...metadata, replyCount: output.replyCount };
    return { ...item, metadata: fresh, fingerprint: fingerprint({ updatedAt: item.updatedAt, metadata: fresh }) };
  }

  /** A review request that links a GitHub PR asks GitHub whether it still waits; anything else stays. */
  private async waitsOnGitHub(message: Message, signal: AbortSignal): Promise<boolean> {
    const url = message.reviewRequest ? GITHUB_PR.exec(message.prUrl ?? '')?.[0] : undefined;
    if (url === undefined) return true;
    return stillWaiting(message, await this.pullRequests.reviewState(url, signal));
  }
}
