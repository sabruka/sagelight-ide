import { z } from 'zod';
import { itemId, type InboxItem, type IsoDate } from '@shared/domain';
import { fingerprint } from '../../domain/fingerprint';
import type { SlackMetadata } from '../../domain/metadata';
import type { ItemSource } from '../../domain/ports';
import { localDate, runValidated, scout, type ClaudeSourceDeps } from './structured';

const TS = /^\d{10}\.\d{6}$/;
const LOOKBACK_DAYS = 7;

const messageSchema = z.object({
  channelId: z
    .string()
    .regex(/^[CDG][A-Z0-9]{6,}$/)
    .describe('The channel id exactly as Slack returns it, e.g. C0123ABCD, or D… for a DM'),
  ts: z.string().regex(TS).describe('The message ts exactly as Slack returns it, e.g. 1765000000.123456'),
  threadTs: z
    .string()
    .regex(TS)
    .nullable()
    .describe("The thread parent's ts when the message is a thread reply, else null"),
  channelName: z.string().min(1).describe('#channel-name, or the other person’s name for a DM'),
  isDm: z.boolean(),
  sender: z.string().min(1).describe('Display name of the person who wrote the message'),
  ask: z.string().min(1).describe('One line: what they need from the owner'),
  context: z.string().describe('One or two sentences of context, or an empty string'),
  replyCount: z.number().int().min(0),
  onCall: z.boolean().describe('True when the message was posted in one of the on-call channels'),
});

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

/** The on-call part of the prompt; empty when the owner names no on-call channels. */
const onCallAsk = (channels: readonly string[], since: string) =>
  channels.length === 0
    ? 'Set "onCall" to false for every message.'
    : `Also collect on-call questions: messages posted since ${since} in ${channels.map((c) => `#${c}`).join(', ')} that nobody has answered (no reply in the thread from anyone). Read each channel from ${since} with slack_read_channel, which shows each message's thread replies; find its channel id with a search such as \`in:#${channels[0]}\`. Skip bot messages. Set "onCall" to true for every message from those channels, including ones that mention the owner, and false for the rest.`;

const prompt = (today: string, since: string, channels: readonly string[]) => `Today is ${today}.

Find the Slack messages waiting on the owner: direct messages to the owner, and messages that @mention the owner, sent since ${since}, that the owner has not answered (no reply from the owner in the thread, or in the channel after the message).

${onCallAsk(channels, since)}

Give the workspace URL from the permalinks you see. For each message give its channel id and ts exactly as Slack returns them; never invent ids. Answer with the structured output only.`;

/** `#Ask-Ops` and `ask-ops` name the same channel. */
const channelKey = (name: string) => name.replace(/^#/, '').toLowerCase();

function toItem(workspaceUrl: string, message: z.infer<typeof messageSchema>, onCall: ReadonlySet<string>): InboxItem {
  const metadata: SlackMetadata = {
    channel: message.channelName,
    channelId: message.channelId,
    sender: message.sender,
    isDm: message.isDm,
    replyCount: message.replyCount,
    // The model's flag only counts for a channel the owner named, so a stray "true" cannot pull a message into On-Call.
    onCall: message.onCall && onCall.has(channelKey(message.channelName)),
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

/** Unanswered DMs, @mentions and on-call channel questions from the last week, through the owner's Slack connector. */
export class ClaudeSlackSource implements ItemSource {
  readonly id = 'slack';

  constructor(private readonly deps: ClaudeSourceDeps) {}

  async fetch(signal: AbortSignal): Promise<InboxItem[]> {
    const agent = scout(this.deps.catalog, 'slack-scout');
    const now = this.deps.clock.now();
    const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000);
    const { models, onCall } = this.deps.settings.get();
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: prompt(localDate(now), localDate(since), onCall.channels),
        model: models.fetch,
        allowedTools: agent.tools,
        maxTurns: 40,
        signal,
      },
      outputSchema,
    );
    const { workspaceUrl } = output;
    if (workspaceUrl === null) return [];
    const onCallChannels = new Set(onCall.channels.map(channelKey));
    const items = output.messages.map((message) => toItem(workspaceUrl, message, onCallChannels));
    return [...new Map(items.map((item) => [item.id, item])).values()];
  }
}
