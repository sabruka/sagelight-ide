import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FeedbackId, PriorityFeedback } from '@shared/domain';
import { iso, makeItem } from '../../domain/testing/items';
import { ClaudePrioritizer, completeRankings } from './claude-prioritizer';
import { InvalidAgentOutputError } from './structured';
import { deps, fakeRunner } from './testing';

const signal = new AbortController().signal;
const a = makeItem('jira', 'PLAT-1');
const b = makeItem('slack', 'D0INVENTED1/1765000000.000100');
const c = makeItem('github-pr', 'acme/web#3');

const ranking = (id: string, rank: number, score = 90 - rank, priority: number | null = null) => ({
  id,
  rank,
  score,
  horizon: 'short' as const,
  rationale: `invented reason ${rank}`,
  priority,
});

describe('completeRankings', () => {
  it('keeps the model’s order and appends items it left out as unranked', () => {
    const rankings = completeRankings([a, b, c], [ranking(c.id, 1), ranking(a.id, 2)]);

    expect([...rankings]).toEqual([
      [c.id, { rank: 1, score: 89, horizon: 'short', rationale: 'invented reason 1' }],
      [a.id, { rank: 2, score: 88, horizon: 'short', rationale: 'invented reason 2' }],
      [b.id, { rank: 3, score: 0, horizon: 'long', rationale: 'unranked' }],
    ]);
  });

  it('drops unknown and repeated ids and closes gaps in the ranks', () => {
    const rankings = completeRankings([a, b], [ranking('jira:INVENTED-9', 1), ranking(b.id, 4), ranking(b.id, 7)]);

    expect([...rankings.entries()].map(([id, r]) => [id, r.rank])).toEqual([
      [b.id, 1],
      [a.id, 2],
    ]);
  });
});

describe('completeRankings with the owner’s priority list', () => {
  const d = makeItem('alert', 'datadog:1');
  const priorities = { before: ['Sentry alerts', 'PLAT epic'], after: ['Slack chatter'] };

  it('ranks items that fit an earlier priority first, in list order, and items that fit a later one last', () => {
    const proposed = [ranking(a.id, 1, 90, 3), ranking(b.id, 2), ranking(c.id, 3, 80, 2), ranking(d.id, 4, 70, 1)];

    const rankings = completeRankings([a, b, c, d], proposed, priorities);

    expect([...rankings.keys()]).toEqual([d.id, c.id, b.id, a.id]);
    expect([...rankings.values()].map((r) => r.rank)).toEqual([1, 2, 3, 4]);
  });

  it('keeps the model’s order within a priority, and counts a number outside the list as none', () => {
    const proposed = [ranking(a.id, 1, 90, 9), ranking(b.id, 2, 80, 1), ranking(c.id, 3, 70, 1)];

    expect([...completeRankings([a, b, c], proposed, priorities).keys()]).toEqual([b.id, c.id, a.id]);
  });

  it('ignores the numbers when there is no list', () => {
    const proposed = [ranking(a.id, 1, 90, 2), ranking(b.id, 2, 80, 1)];

    expect([...completeRankings([a, b], proposed).keys()]).toEqual([a.id, b.id]);
  });
});

describe('ClaudePrioritizer', () => {
  const feedback = (n: number, active = true): PriorityFeedback => ({
    id: `fb-${n}` as FeedbackId,
    itemId: a.id,
    itemSnapshot: { kind: a.kind, title: a.title, metadata: {} },
    direction: 'up',
    reason: `invented reason ${n}`,
    createdAt: iso(new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString()),
    active,
  });

  it('ranks with the prioritizer prompt, the rank model and no tools', async () => {
    const runner = fakeRunner({ rankings: [ranking(b.id, 1), ranking(a.id, 2), ranking(c.id, 3)] });

    const result = await new ClaudePrioritizer(deps(runner)).rank([a, b, c], [], signal);

    expect(result.rankedBy).toBe('claude');
    expect(result.rankings.get(b.id)?.rank).toBe(1);
    expect(runner.queries[0]).toMatchObject({
      systemPrompt: 'prioritizer system prompt',
      model: 'rank-model',
      allowedTools: [],
      prompt: expect.stringContaining('Today is 2026-12-07.'),
    });
    for (const item of [a, b, c]) expect(runner.queries[0]?.prompt).toContain(item.id);
  });

  it('tells the model, on every run, that the owner’s own open PRs weigh more, oldest first', async () => {
    const runner = fakeRunner({ rankings: [] });

    await new ClaudePrioritizer(deps(runner)).rank([a], [], signal);

    expect(runner.queries[0]?.prompt).toContain(
      "The owner's own open PRs (kind github-pr, role author, draft false) weigh more than other items of the same urgency",
    );
    expect(runner.queries[0]?.prompt).toContain('the oldest (createdAt) comes first');
  });

  it('numbers the owner’s priorities around the Basic Prioritization Algorithm and orders by them', async () => {
    const runner = fakeRunner({ rankings: [ranking(a.id, 1, 90, 2), ranking(b.id, 2, 80, 1)] });
    const settings = { priorities: { before: ['Slack DMs'], after: ['Jira tickets'] } };

    const result = await new ClaudePrioritizer(deps(runner, undefined, settings)).rank([a, b], [], signal);

    expect([...result.rankings.keys()]).toEqual([b.id, a.id]);
    expect(runner.queries[0]?.prompt).toContain(
      "The owner's priority list, in order:\n1. Slack DMs\n— Basic Prioritization Algorithm: everything that fits none of the priorities, ranked as usual —\n2. Jira tickets",
    );
  });

  it('asks for no priority when the list is empty', async () => {
    const runner = fakeRunner({ rankings: [ranking(a.id, 1)] });

    await new ClaudePrioritizer(deps(runner)).rank([a], [], signal);

    expect(runner.queries[0]?.prompt).toContain('The owner has no priority list: give every item "priority": null.');
    expect(runner.queries[0]?.prompt).not.toContain('Basic Prioritization Algorithm');
  });

  it('sends the newest 50 active feedback entries', async () => {
    const runner = fakeRunner({ rankings: [ranking(a.id, 1)] });
    const all = [...Array.from({ length: 60 }, (_, n) => feedback(n)), feedback(99, false)];

    await new ClaudePrioritizer(deps(runner)).rank([a], all, signal);

    const prompt = runner.queries[0]!.prompt;
    expect(prompt).toContain('invented reason 59');
    expect(prompt).toContain('invented reason 10');
    expect(prompt).not.toContain('invented reason 9"');
    expect(prompt).not.toContain('invented reason 99');
  });

  it('does not call Claude for an empty Intake', async () => {
    const runner = fakeRunner();

    expect((await new ClaudePrioritizer(deps(runner)).rank([], [], signal)).rankings.size).toBe(0);
    expect(runner.queries).toHaveLength(0);
  });

  it('fails after two invalid answers so the caller can fall back', async () => {
    const runner = fakeRunner({ rankings: [{ id: a.id }] }, { order: [a.id] });

    await expect(new ClaudePrioritizer(deps(runner)).rank([a], [], signal)).rejects.toBeInstanceOf(
      InvalidAgentOutputError,
    );
  });
});

describe('the prioritizer agent', () => {
  const agent = readFileSync(join(import.meta.dirname, '../../../../resources/agents/prioritizer.md'), 'utf8');

  it('counts only reviews asked of the owner as blocking, and ranks team-wide Slack asks below the owner’s own work', () => {
    expect(agent).toContain('Review requests asked of the owner');
    expect(agent).toContain('rank below the owner’s own started Jira tickets and open PRs, whatever their `certainty`');
    expect(agent).not.toContain('weigh a higher certainty as more blocking');
  });
});
