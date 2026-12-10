import { describe, expect, it } from 'vitest';
import { ClaudeReviewRequestScan } from './claude-review-requests';
import { deps, fakeCatalog, fakeRunner, NOW } from './testing';

const signal = new AbortController().signal;
const web = 'https://github.com/invented/web/pull/12';
const api = 'https://github.com/invented/api/pull/7';

function scan(answer: unknown, reviewChannel = 'invented-reviews') {
  const runner = fakeRunner(answer);
  const recorded: Array<{ url: string; at: string; messageUrl: string | null }> = [];
  const job = new ClaudeReviewRequestScan(deps(runner, fakeCatalog(), { reviewChannel }), {
    record: (requests) => void recorded.push(...requests),
  });
  return { job, runner, recorded };
}

describe('ClaudeReviewRequestScan', () => {
  it('asks the review-request-scout about only the PRs given, in the review channel over the last 48 hours', async () => {
    const { job, runner } = scan({ requests: [] });

    await job.run(signal, [web, api]);

    expect(runner.queries).toHaveLength(1);
    expect(runner.queries[0]).toMatchObject({
      systemPrompt: 'review-request-scout system prompt',
      allowedTools: ['mcp__fake__review-request-scout_search'],
      model: 'fetch-model',
    });
    const prompt = runner.queries[0]?.prompt ?? '';
    expect(prompt).toContain(`in #invented-reviews since ${new Date(NOW.getTime() - 48 * 3_600_000).toISOString()}`);
    expect(prompt).toContain(`- ${web}\n- ${api}`);
    expect(prompt).toContain("the owner's own included");
  });

  it('records each given PR asked for, its link cut to the number, and drops PRs it was not asked about', async () => {
    const { job, recorded } = scan({
      requests: [
        { prUrl: `${web}/files`, ts: '1765000000.000100', permalink: null },
        { prUrl: 'https://github.com/invented/other/pull/3', ts: '1765000001.000100', permalink: null },
        { prUrl: 'https://example.com/invented/web/pull/12', ts: '1765000002.000100', permalink: null },
      ],
    });

    await job.run(signal, [web, api]);

    expect(recorded).toEqual([{ url: web, at: new Date(1765000000000).toISOString(), messageUrl: null }]);
  });

  it('matches the given PRs whatever the case of the link', async () => {
    const { job, recorded } = scan({
      requests: [{ prUrl: web.toUpperCase().replace('HTTPS', 'https'), ts: '1765000000.000100', permalink: null }],
    });

    await job.run(signal, [web]);

    expect(recorded).toEqual([{ url: web, at: new Date(1765000000000).toISOString(), messageUrl: null }]);
  });

  it("keeps the asking message's permalink only when it is a Slack message link for that ts", () => {
    const slack = 'https://invented.slack.com/archives/C0INVENTED';
    const reply = `${slack}/p1765000000000100?thread_ts=1764999000.000100&cid=C0INVENTED`;
    const check = async (permalink: string | null) => {
      const { job, recorded } = scan({ requests: [{ prUrl: web, ts: '1765000000.000100', permalink }] });
      await job.run(signal, [web]);
      return recorded[0]?.messageUrl;
    };

    return Promise.all([
      expect(check(`${slack}/p1765000000000100`)).resolves.toBe(`${slack}/p1765000000000100`),
      expect(check(reply)).resolves.toBe(reply),
      expect(check(`${slack}/p1765000999000100`)).resolves.toBeNull(),
      expect(check('https://invented.example.com/archives/C0INVENTED/p1765000000000100')).resolves.toBeNull(),
      expect(check(null)).resolves.toBeNull(),
    ]);
  });

  it('asks for the permalink of the latest message asking', async () => {
    const { job, runner } = scan({ requests: [] });
    await job.run(signal, [web]);
    expect(runner.queries[0]?.prompt).toContain('the ts and permalink of the latest message asking');
  });

  it('reads nothing when the owner names no review channel, or Intake holds no PRs', async () => {
    for (const [channel, urls] of [
      ['', [web]],
      ['invented-reviews', []],
    ] as const) {
      const { job, runner, recorded } = scan({ requests: [] }, channel);
      await job.run(signal, urls);
      expect(runner.queries).toEqual([]);
      expect(recorded).toEqual([]);
    }
  });
});
