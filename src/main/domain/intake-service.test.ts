import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IntakeItem, IntakeSnapshot, ItemId, Ranking, SourceId } from '@shared/domain';
import { openDatabase, type Db } from '../infra/sqlite/database';
import { SqliteAddedItemStore } from '../infra/sqlite/sqlite-added-item-store';
import { SqliteFeedbackStore } from '../infra/sqlite/sqlite-feedback-store';
import { SqliteIntakeRepository } from '../infra/sqlite/sqlite-intake-repository';
import { SqliteItemStateStore } from '../infra/sqlite/sqlite-item-state-store';
import { HeuristicPrioritizer } from './heuristic';
import { IntakeService, UnknownItemError, type IntakeServiceDeps, type Timers } from './intake-service';
import { SourceNeedsSetupError, type ItemSource, type KnownItemRefresher, type Prioritizer } from './ports';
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

type Behaviour = IntakeItem[] | Error | 'hang';

/** A source whose next answer the test sets; counts its fetches. `one` answers single-item reads, by id. */
function source(
  id: SourceId,
  behaviour: Behaviour,
): ItemSource & { calls: number; next: Behaviour; one: Map<ItemId, IntakeItem | null | Error> } {
  const fake = {
    id,
    calls: 0,
    next: behaviour,
    one: new Map<ItemId, IntakeItem | null | Error>(),
    async fetchOne(item: IntakeItem) {
      const answer = fake.one.get(item.id);
      if (answer === undefined) throw new Error(`no single answer for ${item.id}`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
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

type RefresherAnswer = Map<ItemId, IntakeItem | null> | Error | 'hang';

/** A known-row refresher whose next answer the test sets; records the rows it was asked about. */
function refresher(
  sourceId: SourceId,
  answer: RefresherAnswer,
): KnownItemRefresher & { calls: IntakeItem[][]; next: RefresherAnswer; ready: boolean } {
  const fake = {
    sourceId,
    calls: [] as IntakeItem[][],
    next: answer,
    ready: true,
    available: () => fake.ready,
    async refresh(items: readonly IntakeItem[]) {
      fake.calls.push([...items]);
      if (fake.next === 'hang') return new Promise<never>(() => {});
      if (fake.next instanceof Error) throw fake.next;
      return fake.next;
    },
  };
  return fake;
}

/** Ranks items in the order given (unknown ones last); counts calls. */
function claude(order: () => IntakeItem[] | Error): Prioritizer & { calls: IntakeItem[][] } {
  const calls: IntakeItem[][] = [];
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

function service(overrides: Partial<IntakeServiceDeps> = {}) {
  const published: IntakeSnapshot[] = [];
  let id = 0;
  const intake = new IntakeService({
    sources: [],
    prioritizer: claude(() => []),
    fallback: new HeuristicPrioritizer(clock),
    repository: new SqliteIntakeRepository(db),
    feedbackStore: new SqliteFeedbackStore(db),
    itemStateStore: new SqliteItemStateStore(db),
    addedItemStore: new SqliteAddedItemStore(db),
    clock,
    publish: (snapshot) => published.push(snapshot),
    autoRefresh: { free: null, claude: null },
    newId: () => `fb-${++id}`,
    timers: manualTimers(),
    ...overrides,
  });
  return { intake, published };
}

const order = (snapshot: IntakeSnapshot) =>
  snapshot.entries.filter((e) => e.visibility.state === 'active').map((e) => e.item.externalId);

describe('refresh', () => {
  it('runs every source, ranks the active items with Claude and publishes each step', async () => {
    const github = source('github', [review, mine]);
    const jira = source('jira', new Error('agents area not wired yet'));
    const slack = source('slack', new SourceNeedsSetupError('Connect Slack'));
    const prioritizer = claude(() => [mine, review]);
    const { intake, published } = service({
      sources: [
        { source: github, cost: 'free' },
        { source: jira, cost: 'claude' },
        { source: slack, cost: 'claude' },
      ],
      prioritizer,
    });

    await intake.refresh();

    expect(intake.snapshot()).toMatchObject({
      refreshing: false,
      rankedBy: 'claude',
      rankingNotice: null,
      sources: {
        github: { state: 'ok', count: 2 },
        jira: { state: 'error', message: 'agents area not wired yet' },
        slack: { state: 'needs-setup', hint: 'Connect Slack' },
      },
    });
    expect(order(intake.snapshot())).toEqual(['acme/api#2', 'acme/api#1']);
    expect(published[0]?.refreshing).toBe(true);
    expect(published.at(-1)).toEqual(intake.snapshot());
  });

  it('reports a source that never answers as timed out and still finishes', async () => {
    const { intake } = service({
      sources: [
        { source: source('github', [review]), cost: 'free' },
        { source: source('jira', 'hang'), cost: 'claude' },
      ],
      sourceTimeoutMs: 20,
    });

    await intake.refresh();

    expect(intake.snapshot().sources.jira).toMatchObject({ state: 'error', message: 'Timed out after 0.02 s' });
    expect(order(intake.snapshot())).toEqual(['acme/api#1']);
  });

  it('falls back to the heuristic with a notice when Claude ranking fails', async () => {
    const { intake } = service({
      sources: [{ source: source('github', [mine, review]), cost: 'free' }],
      prioritizer: claude(() => new Error('credit balance too low')),
    });

    await intake.refresh();

    expect(intake.snapshot()).toMatchObject({
      rankedBy: 'heuristic',
      rankingNotice: expect.stringContaining('credit balance too low'),
    });
    expect(order(intake.snapshot())).toEqual(['acme/api#1', 'acme/api#2']);
  });

  it('leaves hidden items out of the ranking input', async () => {
    const prioritizer = claude(() => []);
    const github = source('github', [review, mine]);
    const { intake } = service({ sources: [{ source: github, cost: 'free' }], prioritizer });
    await intake.refresh();

    intake.park(review.id, null);
    await intake.refresh();

    expect(prioritizer.calls[1]?.map((i) => i.id)).toEqual([mine.id]);
  });

  it('runs only free sources on a free refresh and never calls Claude', async () => {
    const github = source('github', [review]);
    const jira = source('jira', [ticket]);
    const prioritizer = claude(() => []);
    const { intake } = service({
      sources: [
        { source: github, cost: 'free' },
        { source: jira, cost: 'claude' },
      ],
      prioritizer,
    });

    await intake.refresh('free');

    expect([github.calls, jira.calls, prioritizer.calls.length]).toEqual([1, 0, 0]);
    expect(intake.snapshot()).toMatchObject({ rankedBy: 'heuristic', refreshing: false });
  });

  it('runs the Claude jobs beside the sources on a full refresh only, and a failing one fails nothing', async () => {
    const github = source('github', [review]);
    const runs: string[] = [];
    const { intake } = service({
      sources: [{ source: github, cost: 'free' }],
      claudeJobs: [
        { name: 'ok', run: async () => void runs.push('ok') },
        { name: 'broken', run: () => Promise.reject(new Error('Slack is down')) },
      ],
    });

    await intake.refresh('free');
    expect(runs).toEqual([]);

    await intake.refresh();
    expect(runs).toEqual(['ok']);
    expect(intake.snapshot()).toMatchObject({ refreshing: false, rankingNotice: null });
    expect(intake.snapshot().entries.map((entry) => entry.item.externalId)).toEqual([review.externalId]);
  });

  it('joins a refresh already running, and queues a full refresh behind a free one', async () => {
    const github = source('github', [review]);
    const jira = source('jira', [ticket]);
    const { intake } = service({
      sources: [
        { source: github, cost: 'free' },
        { source: jira, cost: 'claude' },
      ],
    });

    await Promise.all([intake.refresh(), intake.refresh(), intake.refresh('free')]);
    expect([github.calls, jira.calls]).toEqual([1, 1]);

    await Promise.all([intake.refresh('free'), intake.refresh(), intake.refresh()]);
    expect([github.calls, jira.calls]).toEqual([3, 2]);
  });
});

describe('refreshSource', () => {
  it('refreshes one source on its own, without ranking, and leaves the others as they were', async () => {
    const github = source('github', [review]);
    const jira = source('jira', [ticket]);
    const prioritizer = claude(() => []);
    const { intake } = service({
      sources: [
        { source: github, cost: 'free' },
        { source: jira, cost: 'claude' },
      ],
      prioritizer,
    });
    await intake.refresh();
    const githubStatus = intake.snapshot().sources.github;
    const another = makeItem('jira', 'PLAT-2');
    jira.next = [ticket, another];
    clock.set('2026-12-07T09:05:00Z');

    await intake.refreshSource('jira');

    expect([github.calls, jira.calls, prioritizer.calls.length]).toEqual([1, 2, 1]);
    expect(intake.snapshot()).toMatchObject({
      refreshing: false,
      rankedBy: 'claude',
      sources: { github: githubStatus, jira: { state: 'ok', count: 2, finishedAt: iso('2026-12-07T09:05:00Z') } },
    });
    expect(order(intake.snapshot())).toContain('PLAT-2');
  });

  it('joins a refresh that covers the source, and runs right after one that does not', async () => {
    const github = source('github', [review]);
    const jira = source('jira', [ticket]);
    const { intake } = service({
      sources: [
        { source: github, cost: 'free' },
        { source: jira, cost: 'claude' },
      ],
    });

    await Promise.all([intake.refresh(), intake.refreshSource('jira'), intake.refreshSource('github')]);
    expect([github.calls, jira.calls]).toEqual([1, 1]);

    await Promise.all([intake.refresh('free'), intake.refreshSource('jira'), intake.refreshSource('jira')]);
    expect([github.calls, jira.calls]).toEqual([2, 2]);
  });

  it('rejects a source Intake does not have', async () => {
    const { intake } = service({ sources: [{ source: source('github', []), cost: 'free' }] });

    await expect(intake.refreshSource('alerts')).rejects.toThrow('No alerts source');
  });
});

describe('owner actions', () => {
  async function refreshed(overrides: Partial<IntakeServiceDeps> = {}) {
    const result = service({
      sources: [
        { source: source('github', [review, mine]), cost: 'free' },
        { source: source('jira', [ticket]), cost: 'claude' },
      ],
      prioritizer: claude(() => [review, mine, ticket]),
      ...overrides,
    });
    await result.intake.refresh();
    return result;
  }

  it('bumps an item, records the feedback and keeps both across a relaunch', async () => {
    const { intake } = await refreshed();

    intake.bump({ itemId: ticket.id, direction: 'up', reason: 'Blocks the release', toEdge: true });

    expect(order(intake.snapshot())).toEqual(['PLAT-1', 'acme/api#1', 'acme/api#2']);
    const relaunched = service().intake;
    expect(order(relaunched.snapshot())).toEqual(['PLAT-1', 'acme/api#1', 'acme/api#2']);
    expect(relaunched.feedback()).toEqual([
      expect.objectContaining({ itemId: ticket.id, direction: 'up', reason: 'Blocks the release', active: true }),
    ]);
  });

  it('passes active feedback to the next ranking', async () => {
    const prioritizer = claude(() => []);
    const seen: unknown[] = [];
    const { intake } = await refreshed({
      prioritizer: {
        rank: (items, feedback, signal) => {
          seen.push(feedback.map((f) => f.reason));
          return prioritizer.rank(items, feedback, signal);
        },
      },
    });

    intake.bump({ itemId: mine.id, direction: 'down', reason: 'Can wait', toEdge: false });
    await intake.refresh();

    expect(seen.at(-1)).toEqual(['Can wait']);
  });

  it('parks with a reason as down feedback, and restores', async () => {
    const { intake } = await refreshed();

    intake.park(review.id, 'Waiting on the API team');

    expect(order(intake.snapshot())).not.toContain('acme/api#1');
    expect(
      service()
        .intake.snapshot()
        .entries.find((e) => e.item.id === review.id)?.visibility,
    ).toMatchObject({
      state: 'parked',
      reason: 'Waiting on the API team',
    });
    expect(intake.feedback()[0]).toMatchObject({ direction: 'down', reason: 'Waiting on the API team' });

    intake.restore(review.id);
    expect(order(service().intake.snapshot())).toContain('acme/api#1');
  });

  it('brings a snoozed item back on the minute tick and forgets the snooze', async () => {
    const timers = manualTimers();
    const { intake, published } = await refreshed({ timers });
    intake.start();
    intake.snooze(mine.id, iso('2026-12-07T09:30:00Z'));
    expect(order(intake.snapshot())).not.toContain('acme/api#2');

    clock.set('2026-12-07T09:31:00Z');
    const before = published.length;
    timers.active.find((t) => t.ms === 60_000)?.run();

    expect(published.length).toBe(before + 1);
    expect(order(published.at(-1)!)).toContain('acme/api#2');
    expect(new SqliteItemStateStore(db).get(mine.id)).toEqual({ state: 'active' });
  });

  it('toggles and removes feedback durably', async () => {
    const { intake } = await refreshed();
    intake.bump({ itemId: mine.id, direction: 'down', reason: 'first', toEdge: false });
    intake.bump({ itemId: mine.id, direction: 'down', reason: 'second', toEdge: false });
    const [second, first] = intake.feedback();

    intake.setFeedbackActive(first!.id, false);
    intake.removeFeedback(second!.id);

    expect(service().intake.feedback()).toEqual([{ ...first, active: false }]);
  });

  it('rejects actions on items it does not know', async () => {
    const { intake } = await refreshed();
    const unknown = 'jira:NOPE-1' as ItemId;

    expect(() => intake.bump({ itemId: unknown, direction: 'up', reason: 'x', toEdge: false })).toThrow(
      UnknownItemError,
    );
    expect(() => intake.park(unknown, null)).toThrow(UnknownItemError);
  });
});

describe('startup and timers', () => {
  it('shows the last refresh from the database before any new refresh', async () => {
    const { intake } = service({
      sources: [{ source: source('github', [review, mine]), cost: 'free' }],
      prioritizer: claude(() => [mine, review]),
    });
    await intake.refresh();

    const relaunched = service().intake.snapshot();

    expect(relaunched).toEqual(intake.snapshot());
  });

  it('starts with a free refresh and auto-refresh timers when free auto-refresh is on', async () => {
    const github = source('github', [review]);
    const timers = manualTimers();
    const { intake } = service({
      sources: [{ source: github, cost: 'free' }],
      autoRefresh: { free: 5, claude: null },
      timers,
    });

    intake.start();
    await intake.refresh('free');

    expect(github.calls).toBe(1);
    expect(timers.active.map((t) => t.ms).sort((a, b) => a - b)).toEqual([60_000, 300_000]);
  });

  it('reschedules the auto-refresh timers when the settings change', () => {
    const timers = manualTimers();
    const { intake } = service({ autoRefresh: { free: null, claude: null }, timers });
    intake.start();

    intake.settingsChanged({ free: 10, claude: 120 });
    expect(timers.active.map((t) => t.ms).sort((a, b) => a - b)).toEqual([60_000, 600_000, 7_200_000]);

    intake.settingsChanged({ free: null, claude: null });
    expect(timers.active.map((t) => t.ms)).toEqual([60_000]);
  });

  it('stops publishing after dispose', async () => {
    const { intake, published } = service({ sources: [{ source: source('github', 'hang'), cost: 'free' }] });
    const refresh = intake.refresh();

    intake.dispose();
    const count = published.length;
    await refresh;

    expect(published.length).toBe(count);
  });
});

describe('added items', () => {
  const asked = makeItem('jira', 'PLAT-77', { title: 'Invented: the export times out' });

  it('adds items to Intake, counts only the new ones, and keeps them after a restart', () => {
    const { intake, published } = service();

    expect(intake.addItems([asked, ticket])).toBe(2);
    expect(intake.addItems([asked])).toBe(0);

    expect(published.at(-1)?.entries.map((e) => [e.item.externalId, e.addedAt])).toEqual([
      ['PLAT-1', iso('2026-12-07T09:00:00Z')],
      ['PLAT-77', iso('2026-12-07T09:00:00Z')],
    ]);
    const reopened = service().intake.snapshot();
    expect(reopened.entries.map((e) => e.item.externalId).sort()).toEqual(['PLAT-1', 'PLAT-77']);
  });

  it('keeps an added item through a refresh whose source leaves it out, and forgets it once removed', async () => {
    const jira = source('jira', [ticket]);
    const { intake } = service({ sources: [{ source: jira, cost: 'claude' }] });
    intake.addItems([asked]);

    await intake.refresh();
    expect(intake.get(asked.id)).not.toBeNull();

    intake.removeAdded(asked.id);
    expect(intake.get(asked.id)).toBeNull();
    expect(service().intake.get(asked.id)).toBeNull();
  });
});

describe('refreshItem', () => {
  it('reads one item again and merges it alone, in place, without ranking, and keeps it after a restart', async () => {
    const github = source('github', [review, mine]);
    const prioritizer = claude(() => [review, mine]);
    const { intake } = service({ sources: [{ source: github, cost: 'free' }], prioritizer });
    await intake.refresh();
    const ranked = prioritizer.calls.length;
    github.one.set(mine.id, { ...mine, title: 'Invented: renamed', fingerprint: 'moved' });

    await intake.refreshItem(mine.id);

    expect(order(intake.snapshot())).toEqual(['acme/api#1', 'acme/api#2']);
    expect(intake.get(mine.id)?.title).toBe('Invented: renamed');
    expect(github.calls).toBe(1);
    expect(prioritizer.calls).toHaveLength(ranked);
    expect(service().intake.get(mine.id)?.title).toBe('Invented: renamed');
  });

  it('drops an item that no longer needs the owner, unless they added it', async () => {
    const github = source('github', [review, mine]);
    const jira = source('jira', []);
    const asked = makeItem('jira', 'PLAT-77');
    const { intake } = service({
      sources: [
        { source: github, cost: 'free' },
        { source: jira, cost: 'claude' },
      ],
    });
    await intake.refresh();
    intake.addItems([asked]);
    github.one.set(review.id, null);
    jira.one.set(asked.id, null);

    await intake.refreshItem(review.id);
    await intake.refreshItem(asked.id);

    expect(intake.get(review.id)).toBeNull();
    expect(intake.get(asked.id)).not.toBeNull();
  });

  it('brings back a parked item whose fingerprint moved', async () => {
    const github = source('github', [mine]);
    const { intake } = service({ sources: [{ source: github, cost: 'free' }] });
    await intake.refresh();
    intake.park(mine.id, null);
    github.one.set(mine.id, { ...mine, fingerprint: 'moved' });

    await intake.refreshItem(mine.id);

    const entry = intake.snapshot().entries.find((e) => e.item.id === mine.id);
    expect(entry).toMatchObject({ visibility: { state: 'active' }, changedSincePark: true });
  });

  it("rejects with the source's error and leaves the row as it was", async () => {
    const github = source('github', [mine]);
    const { intake } = service({ sources: [{ source: github, cost: 'free' }] });
    await intake.refresh();
    github.one.set(mine.id, new Error('HTTP 502'));

    await expect(intake.refreshItem(mine.id)).rejects.toThrow('HTTP 502');
    expect(intake.get(mine.id)).toEqual(mine);
    await expect(intake.refreshItem(ticket.id)).rejects.toBeInstanceOf(UnknownItemError);
  });

  it('refuses an answer about another item', async () => {
    const github = source('github', [mine]);
    const { intake } = service({ sources: [{ source: github, cost: 'free' }] });
    await intake.refresh();
    github.one.set(mine.id, review);

    await expect(intake.refreshItem(mine.id)).rejects.toThrow(/answered with/);
    expect(intake.get(mine.id)).toEqual(mine);
  });
});

describe('known-row refresh', () => {
  const ticket2 = makeItem('jira', 'PLAT-2');

  async function seeded(answer: RefresherAnswer = new Map(), overrides: Partial<IntakeServiceDeps> = {}) {
    const github = source('github', [review]);
    const jira = source('jira', [ticket, ticket2]);
    const known = refresher('jira', answer);
    const made = service({
      sources: [
        { source: github, cost: 'free' },
        { source: jira, cost: 'claude' },
      ],
      knownRefreshers: [known],
      ...overrides,
    });
    await made.intake.refresh();
    return { ...made, github, jira, known };
  }

  it("a free refresh re-reads that source's known rows, hidden ones included", async () => {
    const { intake, jira, known } = await seeded();
    intake.park(ticket2.id, null);
    known.next = new Map([[ticket.id, { ...ticket, title: 'Invented: fresh' }]]);
    const fetches = jira.calls;

    await intake.refresh('free');

    expect(known.calls.at(-1)?.map((i) => i.id)).toEqual([ticket.id, ticket2.id]);
    expect(intake.get(ticket.id)?.title).toBe('Invented: fresh');
    expect(jira.calls).toBe(fetches);
    expect(intake.snapshot().sources.jira).toMatchObject({ state: 'ok', count: 2 });
  });

  it('merges the pass in one snapshot', async () => {
    const { intake, published, known } = await seeded();
    known.next = new Map([
      [ticket.id, { ...ticket, title: 'Invented: fresh' }],
      [ticket2.id, { ...ticket2, title: 'Invented: fresh too' }],
    ]);
    const before = published.length;

    await intake.refresh('free');

    const after = published.slice(before);
    // refresh-started, the github source, the refresher's source-finished, refresh-finished.
    expect(after).toHaveLength(4);
    const withBoth = (s: IntakeSnapshot) =>
      ['Invented: fresh', 'Invented: fresh too'].every((t) => s.entries.some((e) => e.item.title === t));
    expect(after.filter(withBoth)).toHaveLength(2);
    expect(after.filter((s) => s.entries.some((e) => e.item.title.startsWith('Invented: fresh')))).toHaveLength(2);
  });

  it('skips an unavailable refresher and leaves its chip alone', async () => {
    const { intake, published, known } = await seeded();
    known.ready = false;
    const calls = known.calls.length;
    const chip = intake.snapshot().sources.jira;
    const before = published.length;

    await intake.refresh('free');

    expect(known.calls).toHaveLength(calls);
    expect(intake.snapshot().sources.jira).toEqual(chip);
    expect(published[before]?.sources.jira).toEqual(chip);
  });

  it("a failed pass keeps the chip's status from before", async () => {
    const { intake, known } = await seeded();
    const chip = intake.snapshot().sources.jira;
    expect(chip).toMatchObject({ state: 'ok' });
    known.next = new Error('HTTP 502');
    const calls = known.calls.length;

    await intake.refresh('free');

    expect(known.calls).toHaveLength(calls + 1);
    expect(intake.snapshot().sources.jira).toEqual(chip);
    expect(intake.get(ticket.id)).toEqual(ticket);
    expect(intake.snapshot().refreshing).toBe(false);
  });

  it('a full refresh runs no refreshers', async () => {
    const { intake, known } = await seeded();
    const calls = known.calls.length;

    await intake.refresh('full');

    expect(known.calls).toHaveLength(calls);
    await intake.refresh('free');
    expect(known.calls).toHaveLength(calls + 1);
  });

  it('skips a refresher whose source has no rows, and leaves its chip alone', async () => {
    const alerts = refresher('alerts', new Map());
    const { intake } = await seeded(new Map(), { knownRefreshers: [alerts] });
    const chip = intake.snapshot().sources.alerts;

    await intake.refresh('free');

    expect(alerts.calls).toHaveLength(0);
    expect(intake.snapshot().sources.alerts).toEqual(chip);
  });

  it("keeps the chip's error or setup hint after the pass, and still refreshes the rows", async () => {
    const { intake, jira, known } = await seeded();
    jira.next = new Error('The Jira scout failed');
    await intake.refresh('full');
    const chip = intake.snapshot().sources.jira;
    expect(chip).toMatchObject({ state: 'error' });
    known.next = new Map([[ticket.id, { ...ticket, title: 'Invented: fresh' }]]);

    await intake.refresh('free');

    expect(intake.get(ticket.id)?.title).toBe('Invented: fresh');
    expect(intake.snapshot().sources.jira).toEqual(chip);
  });

  it('refreshSource runs no refreshers', async () => {
    const { intake, known } = await seeded();
    const calls = known.calls.length;

    await intake.refreshSource('github');

    expect(known.calls).toHaveLength(calls);
  });

  it('does not run a refresher whose source this refresh already fetches', async () => {
    const jira = source('jira', [ticket]);
    const known = refresher('jira', new Map());
    const { intake } = service({ sources: [{ source: jira, cost: 'free' }], knownRefreshers: [known] });

    await intake.refresh('free');

    expect(jira.calls).toBe(1);
    expect(known.calls).toHaveLength(0);
  });

  it("updates the added store for an added row's fresh copy", async () => {
    const { intake, known } = await seeded();
    intake.addItems([ticket]);
    known.next = new Map([[ticket.id, { ...ticket, title: 'Invented: fresh' }]]);

    await intake.refresh('free');

    expect(service().intake.get(ticket.id)?.title).toBe('Invented: fresh');
  });

  it('times the pass out with sourceTimeoutMs', async () => {
    const { intake, known } = await seeded(new Map(), { sourceTimeoutMs: 20 });
    const chip = intake.snapshot().sources.jira;
    known.next = 'hang';
    const calls = known.calls.length;

    await intake.refresh('free');

    expect(known.calls).toHaveLength(calls + 1);
    expect(intake.snapshot().sources.jira).toEqual(chip);
    expect(intake.snapshot().refreshing).toBe(false);
  });
});
