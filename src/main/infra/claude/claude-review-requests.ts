import { z } from 'zod';
import type { IsoDate } from '@shared/domain';
import type { ReviewRequestLog } from '../../domain/ports';
import { SLACK_MESSAGE_LINK } from '../../domain/review-requests';
import { SLACK_TS } from './claude-slack-source';
import { runValidated, scout, type ClaudeSourceDeps } from './structured';

/** Intake shows Review requested for this long after the request. */
const LOOKBACK_HOURS = 48;
/** A search per PR, and a thread or two. */
const MAX_TURNS = 20;
/** A GitHub PR link, cut to its number: `/files` or `#discussion…` after it does not matter. */
const GITHUB_PR = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/i;

const outputSchema = z.object({
  requests: z.array(
    z.object({
      prUrl: z.string().describe('The pull request, exactly as listed in the request'),
      ts: z
        .string()
        .regex(SLACK_TS)
        .describe('The ts of the latest message asking for it, exactly as Slack returns it'),
      permalink: z
        .string()
        .nullable()
        .describe("That message's permalink, exactly as Slack returns it; null when Slack gave none"),
    }),
  ),
});

const SLACK_ID = /^[CG][A-Z0-9]{6,}$/;

/** The permalink when it is a Slack message link for that very ts; an invented or mismatched one is dropped. */
function messageLink(permalink: string | null, ts: string): string | null {
  const match = permalink === null ? null : SLACK_MESSAGE_LINK.exec(permalink);
  return match?.[1] === ts.replace('.', '') ? permalink : null;
}

const prompt = (channel: string, since: string, urls: readonly string[]) => {
  const ref = SLACK_ID.test(channel) ? channel : `#${channel}`;
  return `For each of these GitHub pull requests, find whether someone asked for its review in ${ref} since ${since}:

${urls.map((url) => `- ${url}`).join('\n')}

A request is a message or thread reply that links the pull request and asks for a review (or links it for eyes), by anyone, the owner's own included, answered or not. Search the channel for each pull request's link, or read the channel from then with slack_read_channel and the threads of messages with replies with slack_read_thread. For each pull request asked for, give its link as listed above, and the ts and permalink of the latest message asking. Leave out pull requests nobody asked for. Answer with the structured output only.`;
};

/**
 * Asks the review channel whether anyone asked, in the last two days, for review of the PRs in Intake, for Review
 * requested on their rows. Only those PRs, so a busy channel costs no more than the owner's handful.
 */
export class ClaudeReviewRequestScan {
  constructor(
    private readonly deps: ClaudeSourceDeps,
    private readonly log: Pick<ReviewRequestLog, 'record'>,
  ) {}

  async run(signal: AbortSignal, prUrls: readonly string[]): Promise<void> {
    const { reviewChannel, models } = this.deps.settings.get();
    if (reviewChannel === '' || prUrls.length === 0) return;
    const asked = new Map(prUrls.map((url) => [url.toLowerCase(), url]));
    const agent = scout(this.deps.catalog, 'review-request-scout');
    const since = new Date(this.deps.clock.now().getTime() - LOOKBACK_HOURS * 3_600_000).toISOString();
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: prompt(reviewChannel, since, prUrls),
        model: models.fetch,
        allowedTools: agent.tools,
        maxTurns: MAX_TURNS,
        signal,
      },
      outputSchema,
    );
    this.log.record(
      output.requests.flatMap(({ prUrl, ts, permalink }) => {
        const url = asked.get(GITHUB_PR.exec(prUrl)?.[0].toLowerCase() ?? '');
        if (url === undefined) return [];
        return [
          { url, at: new Date(Number(ts) * 1000).toISOString() as IsoDate, messageUrl: messageLink(permalink, ts) },
        ];
      }),
    );
  }
}
