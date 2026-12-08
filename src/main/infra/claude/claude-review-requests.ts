import { z } from 'zod';
import type { IsoDate } from '@shared/domain';
import type { ReviewRequestLog } from '../../domain/ports';
import { SLACK_TS } from './claude-slack-source';
import { runValidated, scout, type ClaudeSourceDeps } from './structured';

/** Intake shows Review requested for this long after the request. */
const LOOKBACK_HOURS = 48;
/** One channel over two days: a read, and a thread or two. */
const MAX_TURNS = 20;
/** A GitHub PR link, cut to its number: `/files` or `#discussion…` after it does not matter. */
const GITHUB_PR = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/i;

const outputSchema = z.object({
  requests: z.array(
    z.object({
      prUrl: z.string().describe('The pull request, as https://github.com/<owner>/<repo>/pull/<number>'),
      ts: z.string().regex(SLACK_TS).describe('The ts of the message asking for it, exactly as Slack returns it'),
    }),
  ),
});

const SLACK_ID = /^[CG][A-Z0-9]{6,}$/;

const prompt = (channel: string, since: string) => {
  const ref = SLACK_ID.test(channel) ? channel : `#${channel}`;
  return `List every message and thread reply posted in ${ref} since ${since} that asks for a review of a GitHub pull request: by anyone, the owner's own included, answered or not. Read the channel from then with slack_read_channel, and read the thread of each message with replies with slack_read_thread, since a request is often a reply ("ready for review again"). For each, give the PR link from the message or its thread and the ts of the message asking. Leave out messages that link no GitHub pull request. Answer with the structured output only.`;
};

/**
 * Reads the review channel for the PRs someone asked to have reviewed in the last two days, for Review requested on
 * their rows. Runs with every Claude refresh, apart from the Slack scout, which may be off.
 */
export class ClaudeReviewRequestScan {
  constructor(
    private readonly deps: ClaudeSourceDeps,
    private readonly log: Pick<ReviewRequestLog, 'record'>,
  ) {}

  async run(signal: AbortSignal): Promise<void> {
    const { reviewChannel, models } = this.deps.settings.get();
    if (reviewChannel === '') return;
    const agent = scout(this.deps.catalog, 'review-request-scout');
    const since = new Date(this.deps.clock.now().getTime() - LOOKBACK_HOURS * 3_600_000).toISOString();
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: prompt(reviewChannel, since),
        model: models.fetch,
        allowedTools: agent.tools,
        maxTurns: MAX_TURNS,
        signal,
      },
      outputSchema,
    );
    this.log.record(
      output.requests.flatMap(({ prUrl, ts }) => {
        const url = GITHUB_PR.exec(prUrl)?.[0];
        return url === undefined ? [] : [{ url, at: new Date(Number(ts) * 1000).toISOString() as IsoDate }];
      }),
    );
  }
}
