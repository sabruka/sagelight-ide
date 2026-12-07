import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { InboxItem, InboxSnapshot, ItemId, Ranking, SourceId } from '@shared/domain';
import { openDatabase, type Db } from '../infra/sqlite/database';
import { SqliteFeedbackStore } from '../infra/sqlite/sqlite-feedback-store';
import { SqliteInboxRepository } from '../infra/sqlite/sqlite-inbox-repository';
import { SqliteItemStateStore } from '../infra/sqlite/sqlite-item-state-store';
import { HeuristicPrioritizer } from './heuristic';
import { InboxService, UnknownItemError, type InboxServiceDeps, type Timers } from './inbox-service';
import { SourceNeedsSetupError, type ItemSource, type Prioritizer } from './ports';
import { iso, makeItem } from './testing/items';

let db: Db;
let clock: { now: () => Date; set: (value: string) => void };

beforeEach(() => {
  db = openDatabase(':memory:');
  let current = new Date('2026-12-07T09:00:00Z');
  clock = { now: () => current, set: (value) => (current = new Date(value)) };
});

afterEach(() => db.close());

const review = makeItem('github-pr', 'acme/api#1', { metadata: { role: 'review-requested' } });
const mine = makeItem('github-pr', 'acme/api#2', { metadata: { role: 'author' } });
const ticket = makeItem('jira', 'PLAT-1', { metadata: { priority: 'High' } });

type Behaviour = InboxItem[] | Error | 'hang';

/** A source whose next answer the test sets; counts its fetches. */
function source(id: SourceId, behaviour: Behaviour): ItemSource & { calls: number; next: Behaviour } {
  const fake = {
    id,
    calls: 0,
    next: behaviour,
    async fetch(signal: AbortSignal) {
      fake.calls += 1;
      const answer = fake.next;
      if (answer === 'hang') return new Promise<never>(() => {});
      if (answer instanceof Error) throw answer;
      signal.throwIfAborted();
      return answer;
    },
  };
  return fake;
}

/** Ranks items in the order given (unknown ones last); counts calls. */
function claude(order: () => InboxItem[] | Error): Prioritizer & { calls: InboxItem[][] } {
  const calls: InboxItem[][] = [];
  return {
    calls,
    async rank(items) {
      calls.push([...items]);
      const answer = order();
      if (answer instanceof Error) throw answer;
      const ids = answer.map((i) => i.id).filter((id) => items.some((i) => i.id === id));
      const rest = items.filter((i) => !ids.includes(i.id)).map((i) => i.id);
      const rankings = new Map<ItemId, Ranking>(
        [...ids, ...rest].map((id, n) => [id, { rank: n + 1, score: 90 - n, horizon: 'short', rationale: 'claude' }]),
      );
      return { rankings, rankedBy: 'claude' };
    },
  };
}

function manualTimers(): Timers & { active: Array<{ ms: number; run: () => void }> } {
  const active: Array<{ ms: number; run: () => void }> = [];
  return {
    active,
    every(ms, run) {
      const timer = { ms, run };
      active.push(timer);
      return () => active.splice(active.indexOf(timer), 1);
    },
  };
}

function service(overrides: Partial<InboxServiceDeps> = {}) {
  const published: InboxSnapshot[] = [];
  let id = 0;
  const inbox = new InboxService({
    sources: [],
    prioritizer: claude(() => []),
    fallback: new HeuristicPrioritizer(clock),
    repository: new SqliteInboxRepository(db),
    feedbackStore: new SqliteFeedbackStore(db),
    itemStateStore: new SqliteItemStateStore(db),
    clock,
    publish: (snapshot) => published.push(snapshot),
    autoRefresh: { free: null, claude: null },
    newId: () => `fb-${++id}`,
    timers: manualTimers(),
    ...overrides,
  });
  return { inbox, published };
}

const order = (snapshot: InboxSnapshot) =>
  snapshot.entries.filter((e) => e.visibility.state === 'active').map((e) => e.item.externalId);

describe('refresh', () => {
  it('runs every source, ranks the active items with Claude and publishes each step', async () => {
    const github = source('github', [review, mine]);
    const jira = source('jira', new Error('agents area not wired yet'));
    const slack = source('slack', new SourceNeedsSetupError('Connect Slack'));
    const prioritizer = claude(() => [mine, review]);
    const { inbox, published } = service({
      sources: [
        { source: github, cost: 'free' },
        { source: jira, cost: 'claude' },
        { source: slack, cost: 'claude' },
      ],
      prioritizer,
    });

    await inbox.refresh();

    expect(inbox.snapshot()).toMatchObject({
      refreshing: false,
      rankedBy: 'claude',
      rankingNotice: null,
      sources: {
        github: { state: 'ok', count: 2 },
        jira: { state: 'error', message: 'agents area not wired yet' },
        slack: { state: 'needs-setup', hint: 'Connect Slack' },
      },
    });
    expect(order(inbox.snapshot())).toEqual(['acme/api#2', 'acme/api#1']);
    expect(published[0]?.refreshing).toBe(true);
    expect(published.at(-1)).toEqual(inbox.snapshot());
  });

  it('reports a source that never answers as timed out and still finishes', async () => {
    const { inbox } = service({
      sources: [
        { source: source('github', [review]), cost: 'free' },
        { source: source('jira', 'hang'), cost: 'claude' },
      ],
      sourceTimeoutMs: 20,
    });

    await inbox.refresh();

    expect(inbox.snapshot().sources.jira).toMatchObject({ state: 'error', message: 'Timed out after 0.02 s' });
    expect(order(inbox.snapshot())).toEqual(['acme/api#1']);
  });

  it('falls back to the heuristic with a notice when Claude ranking fails', async () => {
    const { inbox } = service({
      sources: [{ source: source('github', [mine, review]), cost: 'free' }],
      prioritizer: claude(() => new Error('credit balance too low')),
    });

    await inbox.refresh();

    expect(inbox.snapshot()).toMatchObject({
      rankedBy: 'heuristic',
      rankingNotice: expect.stringContaining('credit balance too low'),
    });
    expect(order(inbox.snapshot())).toEqual(['acme/api#1', 'acme/api#2']);
  });

  it('leaves hidden items out of the ranking input', async () => {
    const prioritizer = claude(() => []);
    const github = source('github', [review, mine]);
    const { inbox } = service({ sources: [{ source: github, cost: 'free' }], prioritizer });
    await inbox.refresh();

    inbox.park(review.id, null);
    await inbox.refresh();

    expect(prioritizer.calls[1]?.map((i) => i.id)).toEqual([mine.id]);
  });

  it('runs only free sources on a free refresh and never calls Claude', async () => {
    const github = source('github', [review]);
    const jira = source('jira', [ticket]);
    const prioritizer = claude(() => []);
    const { inbox } = service({
      sources: [
        { source: github, cost: 'free' },
        { source: jira, cost: 'claude' },
      ],
      prioritizer,
    });

    await inbox.refresh('free');

    expect([github.calls, jira.calls, prioritizer.calls.length]).toEqual([1, 0, 0]);
    expect(inbox.snapshot()).toMatchObject({ rankedBy: 'heuristic', refreshing: false });
  });

  it('joins a refresh already running, and queues a full refresh behind a free one', async () => {
    const github = source('github', [review]);
    const jira = source('jira', [ticket]);
    const { inbox } = service({
      sources: [
        { source: github, cost: 'free' },
        { source: jira, cost: 'claude' },
      ],
    });

    await Promise.all([inbox.refresh(), inbox.refresh(), inbox.refresh('free')]);
    expect([github.calls, jira.calls]).toEqual([1, 1]);

    await Promise.all([inbox.refresh('free'), inbox.refresh(), inbox.refresh()]);
    expect([github.calls, jira.calls]).toEqual([3, 2]);
  });
});

describe('owner actions', () => {
  async function refreshed(overrides: Partial<InboxServiceDeps> = {}) {
    const result = service({
      sources: [
        { source: source('github', [review, mine]), cost: 'free' },
        { source: source('jira', [ticket]), cost: 'claude' },
      ],
      prioritizer: claude(() => [review, mine, ticket]),
      ...overrides,
    });
    await result.inbox.refresh();
    return result;
  }

  it('bumps an item, records the feedback and keeps both across a relaunch', async () => {
    const { inbox } = await refreshed();

    inbox.bump({ itemId: ticket.id, direction: 'up', reason: 'Blocks the release', toEdge: true });

    expect(order(inbox.snapshot())).toEqual(['PLAT-1', 'acme/api#1', 'acme/api#2']);
    const relaunched = service().inbox;
    expect(order(relaunched.snapshot())).toEqual(['PLAT-1', 'acme/api#1', 'acme/api#2']);
    expect(relaunched.feedback()).toEqual([
      expect.objectContaining({ itemId: ticket.id, direction: 'up', reason: 'Blocks the release', active: true }),
    ]);
  });

  it('passes active feedback to the next ranking', async () => {
    const prioritizer = claude(() => []);
    const seen: unknown[] = [];
    const { inbox } = await refreshed({
      prioritizer: {
        rank: (items, feedback, signal) => {
          seen.push(feedback.map((f) => f.reason));
          return prioritizer.rank(items, feedback, signal);
        },
      },
    });

    inbox.bump({ itemId: mine.id, direction: 'down', reason: 'Can wait', toEdge: false });
    await inbox.refresh();

    expect(seen.at(-1)).toEqual(['Can wait']);
  });

  it('parks with a reason as down feedback, and restores', async () => {
    const { inbox } = await refreshed();

    inbox.park(review.id, 'Waiting on the API team');

    expect(order(inbox.snapshot())).not.toContain('acme/api#1');
    expect(
      service()
        .inbox.snapshot()
        .entries.find((e) => e.item.id === review.id)?.visibility,
    ).toMatchObject({
      state: 'parked',
      reason: 'Waiting on the API team',
    });
    expect(inbox.feedback()[0]).toMatchObject({ direction: 'down', reason: 'Waiting on the API team' });

    inbox.restore(review.id);
    expect(order(service().inbox.snapshot())).toContain('acme/api#1');
  });

  it('brings a snoozed item back on the minute tick and forgets the snooze', async () => {
    const timers = manualTimers();
    const { inbox, published } = await refreshed({ timers });
    inbox.start();
    inbox.snooze(mine.id, iso('2026-12-07T09:30:00Z'));
    expect(order(inbox.snapshot())).not.toContain('acme/api#2');

    clock.set('2026-12-07T09:31:00Z');
    const before = published.length;
    timers.active.find((t) => t.ms === 60_000)?.run();

    expect(published.length).toBe(before + 1);
    expect(order(published.at(-1)!)).toContain('acme/api#2');
    expect(new SqliteItemStateStore(db).get(mine.id)).toEqual({ state: 'active' });
  });

  it('toggles and removes feedback durably', async () => {
    const { inbox } = await refreshed();
    inbox.bump({ itemId: mine.id, direction: 'down', reason: 'first', toEdge: false });
    inbox.bump({ itemId: mine.id, direction: 'down', reason: 'second', toEdge: false });
    const [second, first] = inbox.feedback();

    inbox.setFeedbackActive(first!.id, false);
    inbox.removeFeedback(second!.id);

    expect(service().inbox.feedback()).toEqual([{ ...first, active: false }]);
  });

  it('rejects actions on items it does not know', async () => {
    const { inbox } = await refreshed();
    const unknown = 'jira:NOPE-1' as ItemId;

    expect(() => inbox.bump({ itemId: unknown, direction: 'up', reason: 'x', toEdge: false })).toThrow(
      UnknownItemError,
    );
    expect(() => inbox.park(unknown, null)).toThrow(UnknownItemError);
  });
});

describe('startup and timers', () => {
  it('shows the last refresh from the database before any new refresh', async () => {
    const { inbox } = service({
      sources: [{ source: source('github', [review, mine]), cost: 'free' }],
      prioritizer: claude(() => [mine, review]),
    });
    await inbox.refresh();

    const relaunched = service().inbox.snapshot();

    expect(relaunched).toEqual(inbox.snapshot());
  });

  it('starts with a free refresh and auto-refresh timers when free auto-refresh is on', async () => {
    const github = source('github', [review]);
    const timers = manualTimers();
    const { inbox } = service({
      sources: [{ source: github, cost: 'free' }],
      autoRefresh: { free: 5, claude: null },
      timers,
    });

    inbox.start();
    await inbox.refresh('free');

    expect(github.calls).toBe(1);
    expect(timers.active.map((t) => t.ms).sort((a, b) => a - b)).toEqual([60_000, 300_000]);
  });

  it('reschedules the auto-refresh timers when the settings change', () => {
    const timers = manualTimers();
    const { inbox } = service({ autoRefresh: { free: null, claude: null }, timers });
    inbox.start();

    inbox.settingsChanged({ free: 10, claude: 120 });
    expect(timers.active.map((t) => t.ms).sort((a, b) => a - b)).toEqual([60_000, 600_000, 7_200_000]);

    inbox.settingsChanged({ free: null, claude: null });
    expect(timers.active.map((t) => t.ms)).toEqual([60_000]);
  });

  it('stops publishing after dispose', async () => {
    const { inbox, published } = service({ sources: [{ source: source('github', 'hang'), cost: 'free' }] });
    const refresh = inbox.refresh();

    inbox.dispose();
    const count = published.length;
    await refresh;

    expect(published.length).toBe(count);
  });
});
