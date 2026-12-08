import { describe, expect, it } from 'vitest';
import { ClaudeReviewRequestScan } from './claude-review-requests';
import { deps, fakeCatalog, fakeRunner, NOW } from './testing';

const signal = new AbortController().signal;

function scan(answer: unknown, reviewChannel = 'invented-reviews') {
  const runner = fakeRunner(answer);
  const recorded: Array<{ url: string; at: string }> = [];
  const job = new ClaudeReviewRequestScan(deps(runner, fakeCatalog(), { reviewChannel }), {
    record: (requests) => void recorded.push(...requests),
  });
  return { job, runner, recorded };
}

describe('ClaudeReviewRequestScan', () => {
  it("asks the review-request-scout for every PR review request in the review channel in the last 48 hours, the owner's own included", async () => {
    const { job, runner } = scan({ requests: [] });

    await job.run(signal);

    expect(runner.queries).toHaveLength(1);
    expect(runner.queries[0]).toMatchObject({
      systemPrompt: 'review-request-scout system prompt',
      allowedTools: ['mcp__fake__review-request-scout_search'],
      model: 'fetch-model',
    });
    const prompt = runner.queries[0]?.prompt ?? '';
    expect(prompt).toContain(`in #invented-reviews since ${new Date(NOW.getTime() - 48 * 3_600_000).toISOString()}`);
    expect(prompt).toContain("the owner's own included");
    expect(prompt).toContain('slack_read_thread');
  });

  it('records each GitHub PR asked for, its link cut to the number, with the time it was asked', async () => {
    const { job, recorded } = scan({
      requests: [
        { prUrl: 'https://github.com/invented/web/pull/12/files', ts: '1765000000.000100' },
        { prUrl: 'https://example.com/invented/web/pull/13', ts: '1765000001.000100' },
      ],
    });

    await job.run(signal);

    expect(recorded).toEqual([
      { url: 'https://github.com/invented/web/pull/12', at: new Date(1765000000000).toISOString() },
    ]);
  });

  it('reads nothing when the owner names no review channel', async () => {
    const { job, runner, recorded } = scan({ requests: [] }, '');

    await job.run(signal);

    expect(runner.queries).toEqual([]);
    expect(recorded).toEqual([]);
  });
});
