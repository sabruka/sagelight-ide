import { describe, expect, it } from 'vitest';
import type { FeedbackId, IntakeItem, ItemId, Ranking, SourceStatus } from '@shared/domain';
import {
  bumpFeedback,
  initialState,
  rankingInput,
  reduce,
  toSnapshot,
  toStoredRefresh,
  type IntakeEvent,
  type IntakeState,
} from './intake-state';
import { iso, makeItem } from './testing/items';

const T0 = iso('2026-12-07T09:00:00Z');
const T1 = iso('2026-12-07T09:01:00Z');
const T2 = iso('2026-12-07T10:00:00Z');

const empty = (): IntakeState =>
  initialState({
    refresh: null,
    displayOrder: null,
    visibility: new Map(),
    feedback: [],
    autoRefresh: { free: 5, claude: null },
  });

const run = (state: IntakeState, ...events: IntakeEvent[]) => events.reduce(reduce, state);
const ok = (sourceId: 'github' | 'jira' | 'slack', items: IntakeItem[], at = T1): IntakeEvent => ({
  type: 'source-finished',
  sourceId,
  outcome: { type: 'ok', items },
  at,
});
const claudeRanked = (order: IntakeItem[], at = T1): IntakeEvent => ({
  type: 'ranking-applied',
  result: {
    rankedBy: 'claude',
    rankings: new Map<ItemId, Ranking>(
      order.map((item, i) => [
        item.id,
        { rank: i + 1, score: 90 - i * 10, horizon: 'short', rationale: `claude #${i + 1}` },
      ]),
    ),
  },
  notice: null,
  at,
});
const titles = (state: IntakeState, now = T2) =>
  toSnapshot(state, now)
    .entries.filter((e) => e.visibility.state === 'active')
    .map((e) => e.item.externalId);
const entry = (state: IntakeState, item: IntakeItem, now = T2) =>
  toSnapshot(state, now).entries.find((e) => e.item.id === item.id);
const feedbackId = (n: number) => `fb-${n}` as FeedbackId;

const review = makeItem('github-pr', 'acme/api#1', { metadata: { role: 'review-requested' } });
const mine = makeItem('github-pr', 'acme/api#2', { metadata: { role: 'author', ci: 'passing' } });
const issue = makeItem('github-issue', 'acme/api#3');
const ticket = makeItem('jira', 'PLAT-1', { metadata: { priority: 'High', status: 'To Do' } });
const dm = makeItem('slack', 'D1/1700000000.000100', { metadata: { isDm: true, replyCount: 0 } });

const ranked = () =>
  run(
    empty(),
    { type: 'refresh-started', kind: 'full', sourceIds: ['github', 'jira', 'slack'], at: T0 },
    ok('github', [review, mine, issue]),
    ok('jira', [ticket]),
    ok('slack', [dm]),
    claudeRanked([mine, ticket, dm, review, issue]),
  );

describe('refresh lifecycle', () => {
  it('is refreshing from start until the ranking lands, with each source reporting as it finishes', () => {
    const started = run(empty(), { type: 'refresh-started', kind: 'full', sourceIds: ['github', 'jira'], at: T0 });
    expect(toSnapshot(started, T0)).toMatchObject({
      refreshing: true,
      sources: { github: { state: 'running' }, jira: { state: 'running' }, slack: { state: 'idle' } },
    });

    const fetched = run(started, ok('github', [review, mine]), {
      type: 'source-finished',
      sourceId: 'jira',
      outcome: { type: 'error', message: 'boom' },
      at: T1,
    });
    expect(toSnapshot(fetched, T1)).toMatchObject({
      refreshing: true,
      sources: { github: { state: 'ok', count: 2 }, jira: { state: 'error', message: 'boom' } },
    });

    const done = run(fetched, claudeRanked([mine, review], T2));
    expect(toSnapshot(done, T2)).toMatchObject({ refreshing: false, lastRefreshedAt: T2, rankedBy: 'claude' });
  });

  it('shows fetched items at their heuristic place before any ranking', () => {
    const state = run(empty(), ok('github', [mine, review]));

    expect(titles(state)).toEqual(['acme/api#1', 'acme/api#2']);
    expect(entry(state, review)?.ranking).toMatchObject({ rank: 1, rationale: 'Review requested' });
  });

  it('orders by the Claude ranking and numbers ranks by display position', () => {
    const state = ranked();

    expect(titles(state)).toEqual(['acme/api#2', 'PLAT-1', 'D1/1700000000.000100', 'acme/api#1', 'acme/api#3']);
    expect(toSnapshot(state, T2).entries.map((e) => e.ranking.rank)).toEqual([1, 2, 3, 4, 5]);
    expect(entry(state, ticket)?.ranking.rationale).toBe('claude #2');
  });

  it('keeps a failed source’s last good items', () => {
    const state = run(ranked(), {
      type: 'source-finished',
      sourceId: 'jira',
      outcome: { type: 'needs-setup', hint: 'Connect Jira' },
      at: T2,
    });

    expect(entry(state, ticket)).toBeDefined();
    expect(toSnapshot(state, T2).sources.jira).toEqual({ state: 'needs-setup', hint: 'Connect Jira' });
  });

  it('carries a fallback notice from the ranking', () => {
    const state = run(ranked(), {
      type: 'ranking-applied',
      result: { rankedBy: 'heuristic', rankings: new Map() },
      notice: 'Claude ranking failed',
      at: T2,
    });

    expect(toSnapshot(state, T2)).toMatchObject({ rankedBy: 'heuristic', rankingNotice: 'Claude ranking failed' });
  });
});

describe('free refresh merge', () => {
  const updatedMine = makeItem('github-pr', 'acme/api#2', {
    metadata: { role: 'author', ci: 'failing' },
    updatedAt: iso('2026-12-07T09:30:00Z'),
  });
  const newReview = makeItem('github-pr', 'acme/web#7', { metadata: { role: 'review-requested' } });

  const merged = () =>
    run(
      ranked(),
      { type: 'refresh-started', kind: 'free', sourceIds: ['github'], at: T2 },
      ok('github', [updatedMine, review, newReview], T2),
      { type: 'refresh-finished', at: T2 },
    );

  it('keeps Claude’s order and rationale for known items and drops items the source no longer returns', () => {
    const state = merged();

    expect(titles(state).filter((t) => t !== 'acme/web#7')).toEqual([
      'acme/api#2',
      'PLAT-1',
      'D1/1700000000.000100',
      'acme/api#1',
    ]);
    expect(entry(state, updatedMine)).toMatchObject({
      item: { metadata: { ci: 'failing' } },
      ranking: { rationale: 'claude #1' },
    });
    expect(entry(state, issue)).toBeUndefined();
  });

  it('places a new item by its heuristic score', () => {
    // Its heuristic score of 70 lands after the rows Claude scored 90, 80 and 70, before the 60.
    expect(titles(merged())).toEqual(['acme/api#2', 'PLAT-1', 'D1/1700000000.000100', 'acme/web#7', 'acme/api#1']);
    expect(entry(merged(), newReview)?.ranking.rationale).toBe('Review requested');
  });

  it('still reports Intake as ranked by Claude and records the refresh time', () => {
    expect(toSnapshot(merged(), T2)).toMatchObject({ rankedBy: 'claude', refreshing: false, lastRefreshedAt: T2 });
  });

  it('ranks by heuristic when nothing has been ranked yet', () => {
    const state = run(empty(), ok('github', [mine]), { type: 'refresh-finished', at: T1 });

    expect(toSnapshot(state, T1).rankedBy).toBe('heuristic');
  });
});

describe('bump', () => {
  it('moves the item and records active feedback on it', () => {
    const feedback = bumpFeedback(ticket, 'up', 'Blocks the release', feedbackId(1), T2);
    const state = run(ranked(), { type: 'bumped', feedback, toEdge: false, at: T2 });

    expect(titles(state).slice(0, 2)).toEqual(['PLAT-1', 'acme/api#2']);
    expect(entry(state, ticket)?.ranking.rank).toBe(1);
    expect(entry(state, mine)?.ranking.rank).toBe(2);
    expect(entry(state, ticket)?.feedback).toEqual([feedback]);
  });

  it('moves the item to the bottom with toEdge', () => {
    const feedback = bumpFeedback(mine, 'down', 'Can wait', feedbackId(1), T2);
    const state = run(ranked(), { type: 'bumped', feedback, toEdge: true, at: T2 });

    expect(titles(state).at(-1)).toBe('acme/api#2');
  });

  it('lists only active feedback, newest first', () => {
    const first = bumpFeedback(ticket, 'up', 'first', feedbackId(1), T1);
    const second = bumpFeedback(ticket, 'up', 'second', feedbackId(2), T2);
    const state = run(
      ranked(),
      { type: 'bumped', feedback: first, toEdge: false, at: T1 },
      { type: 'bumped', feedback: second, toEdge: false, at: T2 },
      { type: 'feedback-toggled', id: first.id, active: false, at: T2 },
    );

    expect(entry(state, ticket)?.feedback.map((f) => f.reason)).toEqual(['second']);

    const removed = run(state, { type: 'feedback-removed', id: second.id, at: T2 });
    expect(removed.feedback.map((f) => f.reason)).toEqual(['first']);
  });
});

describe('park', () => {
  const parked = (reason: string | null = 'Waiting on design') =>
    run(ranked(), {
      type: 'parked',
      itemId: ticket.id,
      reason,
      feedback: reason ? bumpFeedback(ticket, 'down', reason, feedbackId(9), T1) : null,
      at: T1,
    });

  it('hides the item and leaves it out of the ranking input', () => {
    const state = parked();

    expect(titles(state)).not.toContain('PLAT-1');
    expect(entry(state, ticket)?.visibility).toMatchObject({ state: 'parked', reason: 'Waiting on design' });
    expect(rankingInput(state, T2).map((i) => i.id)).not.toContain(ticket.id);
  });

  it('records a park reason as down feedback', () => {
    expect(parked().feedback[0]).toMatchObject({ itemId: ticket.id, direction: 'down', reason: 'Waiting on design' });
    expect(parked(null).feedback).toEqual([]);
  });

  it('stays parked while the source reports the same item', () => {
    const state = run(parked(), ok('jira', [ticket], T2));

    expect(entry(state, ticket)?.visibility.state).toBe('parked');
  });

  it('comes back flagged when its fingerprint changes at the source', () => {
    const moved = makeItem('jira', 'PLAT-1', { metadata: { priority: 'High', status: 'In Review' } });
    const state = run(parked(), ok('jira', [moved], T2));

    expect(entry(state, moved)).toMatchObject({ visibility: { state: 'active' }, changedSincePark: true });
  });

  it('clears the changed flag once the owner acts on the item', () => {
    const moved = makeItem('jira', 'PLAT-1', { metadata: { priority: 'High', status: 'In Review' } });
    const state = run(parked(), ok('jira', [moved], T2), {
      type: 'bumped',
      feedback: bumpFeedback(moved, 'up', 'Now urgent', feedbackId(3), T2),
      toEdge: false,
      at: T2,
    });

    expect(entry(state, moved)?.changedSincePark).toBe(false);
  });

  it('comes back to its old slot on restore', () => {
    const state = run(parked(), { type: 'restored', itemId: ticket.id, at: T2 });

    expect(titles(state)).toEqual(titles(ranked()));
  });

  it('is slotted back by its last score when a ranking runs while it is hidden', () => {
    const state = run(parked(), claudeRanked([review, mine, dm, issue], T2), {
      type: 'restored',
      itemId: ticket.id,
      at: T2,
    });

    // PLAT-1 last scored 80, so it lands after the new 90 and 80 rows.
    expect(titles(state)).toEqual(['acme/api#1', 'acme/api#2', 'PLAT-1', 'D1/1700000000.000100', 'acme/api#3']);
  });
});

describe('snooze', () => {
  const until = iso('2026-12-07T09:30:00Z');
  const snoozed = () => run(ranked(), { type: 'snoozed', itemId: dm.id, until, at: T1 });

  it('hides the item until the snooze ends', () => {
    expect(entry(snoozed(), dm, T1)?.visibility).toEqual({ state: 'snoozed', at: T1, until });
    expect(titles(snoozed(), T1)).not.toContain(dm.externalId);
  });

  it('shows the item again once the snooze time has passed', () => {
    expect(entry(snoozed(), dm, until)?.visibility).toEqual({ state: 'active' });
    expect(rankingInput(snoozed(), until).map((i) => i.id)).toContain(dm.id);
  });

  it('can be restored early', () => {
    const state = run(snoozed(), { type: 'restored', itemId: dm.id, at: T1 });

    expect(entry(state, dm, T1)?.visibility).toEqual({ state: 'active' });
  });
});

describe('snapshot', () => {
  it('lists active entries first, then hidden ones, with ranks 1..n', () => {
    const state = run(ranked(), { type: 'parked', itemId: mine.id, reason: null, feedback: null, at: T1 });
    const entries = toSnapshot(state, T2).entries;

    expect(entries.at(-1)?.item.id).toBe(mine.id);
    expect(entries.map((e) => e.ranking.rank)).toEqual([1, 2, 3, 4, 5]);
  });

  it('round-trips through the stored refresh and display order', () => {
    const bumped = run(ranked(), {
      type: 'bumped',
      feedback: bumpFeedback(issue, 'up', 'Quick win', feedbackId(1), T2),
      toEdge: true,
      at: T2,
    });
    const stored = toStoredRefresh(bumped, T2);

    const reloaded = initialState({
      refresh: stored,
      displayOrder: bumped.list.map((r) => r.item.id),
      visibility: new Map(),
      feedback: bumped.feedback,
      autoRefresh: { free: 5, claude: null },
    });

    expect(toSnapshot(reloaded, T2)).toEqual({ ...toSnapshot(bumped, T2), lastRefreshedAt: T2 });
  });
});

describe('added items', () => {
  const asked = makeItem('jira', 'PLAT-77', { title: 'Invented: the export times out' });
  const thread = makeItem('slack', 'C9/1700000000.000900', { title: 'Invented: can you look at this?' });
  const added = (items: IntakeItem[], at = T1): IntakeEvent => ({ type: 'items-added', items, at });
  const removed = (item: IntakeItem, at = T2): IntakeEvent => ({ type: 'added-removed', itemId: item.id, at });

  it('puts added items in the list with when they were added', () => {
    const state = run(ranked(), added([asked, thread]));

    expect(entry(state, asked)?.addedAt).toBe(T1);
    expect(entry(state, thread)?.addedAt).toBe(T1);
    expect(entry(state, ticket)?.addedAt).toBeNull();
  });

  it('keeps an added item when its source refreshes without it', () => {
    const state = run(ranked(), added([asked]), ok('jira', [ticket], T2));

    expect(entry(state, asked)?.addedAt).toBe(T1);
  });

  it('takes the fresh copy when the source returns it, keeps it added, and leaves one row', () => {
    const fresh = { ...asked, title: 'Invented: the export times out on big orgs' };
    const state = run(ranked(), added([asked]), ok('jira', [ticket, fresh], T2));

    const rows = toSnapshot(state, T2).entries.filter((e) => e.item.id === asked.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ item: { title: fresh.title }, addedAt: T1 });
  });

  it('keeps its first addedAt when added again, with the new copy', () => {
    const again = { ...asked, title: 'Invented: renamed' };
    const state = run(ranked(), added([asked]), added([again], T2));

    expect(entry(state, asked)).toMatchObject({ item: { title: again.title }, addedAt: T1 });
  });

  it('drops a removed item no source returns', () => {
    const state = run(ranked(), added([asked]), removed(asked));

    expect(entry(state, asked)).toBeUndefined();
  });

  it('only unpins a removed item its source still returns', () => {
    const state = run(ranked(), added([asked]), ok('jira', [ticket, asked], T2), removed(asked));

    expect(entry(state, asked)?.addedAt).toBeNull();
  });

  it('keeps items added while their source is refreshing', () => {
    const state = run(
      ranked(),
      { type: 'refresh-started', kind: 'full', sourceIds: ['jira'], at: T1 },
      added([asked], T1),
      ok('jira', [ticket], T2),
    );

    expect(entry(state, asked)?.addedAt).toBe(T1);
  });

  it('round-trips: items only the owner added load back from the added store, not the stored refresh', () => {
    const state = run(ranked(), added([asked]), ok('jira', [ticket], T2));
    const stored = toStoredRefresh(state, T2);

    expect(stored.items.map((item) => item.id)).not.toContain(asked.id);
    const reloaded = initialState({
      refresh: stored,
      displayOrder: null,
      visibility: new Map(),
      feedback: [],
      autoRefresh: { free: 5, claude: null },
      added: [{ item: asked, addedAt: T1 }],
    });
    expect(entry(reloaded, asked)?.addedAt).toBe(T1);
    expect(entry(run(reloaded, removed(asked)), asked)).toBeUndefined();
  });
});

describe('settings', () => {
  it('records the new auto-refresh intervals', () => {
    const state = run(empty(), { type: 'settings-changed', autoRefresh: { free: null, claude: 60 }, at: T0 });

    expect(state.autoRefresh).toEqual({ free: null, claude: 60 });
  });
});

describe('known-row refresh outcomes', () => {
  const jiraA = makeItem('jira', 'PLAT-10', { metadata: { priority: 'High' } });
  const jiraB = makeItem('jira', 'PLAT-11', { metadata: { priority: 'Low' } });
  const jiraC = makeItem('jira', 'PLAT-12');
  const refreshed = (
    items: Array<[IntakeItem, IntakeItem | null]>,
    at = T2,
    before: SourceStatus = { state: 'idle' },
  ): IntakeEvent => ({
    type: 'source-finished',
    sourceId: 'jira',
    outcome: { type: 'refreshed', items: new Map(items.map(([old, fresh]) => [old.id, fresh])), before },
    at,
  });
  const seeded = () =>
    run(
      empty(),
      { type: 'refresh-started', kind: 'full', sourceIds: ['jira'], at: T0 },
      ok('jira', [jiraA, jiraB, jiraC]),
      claudeRanked([jiraB, jiraA, jiraC]),
    );

  it('a refreshed outcome applies every fresh copy in one state change', () => {
    const state = seeded();
    const a2 = { ...jiraA, title: 'A renamed' };
    const b2 = { ...jiraB, title: 'B renamed' };
    const next = reduce(
      state,
      refreshed([
        [jiraA, a2],
        [jiraB, b2],
        [jiraC, null],
      ]),
    );

    expect(next.list.map((r) => r.item.title)).toEqual(['B renamed', 'A renamed']);
    expect(next.list.map((r) => r.assessment)).toEqual(state.list.slice(0, 2).map((r) => r.assessment));
    expect(next.sources.jira).toEqual({ state: 'ok', count: 2, finishedAt: T2 });
  });

  it('marks an added row addedOnly when its copy is null, and brings a moved parked row back', () => {
    const added = run(seeded(), { type: 'items-added', items: [jiraC], at: T1 });
    const parked = run(added, { type: 'parked', itemId: jiraA.id, reason: null, feedback: null, at: T1 });
    const next = reduce(
      parked,
      refreshed([
        [jiraC, null],
        [jiraA, { ...jiraA, fingerprint: 'moved' }],
      ]),
    );

    expect(next.list.some((r) => r.item.id === jiraC.id)).toBe(true);
    expect(next.addedOnly.has(jiraC.id)).toBe(true);
    expect(next.visibility.has(jiraA.id)).toBe(false);
    expect(next.changedSincePark.has(jiraA.id)).toBe(true);
    expect(next.sources.jira).toMatchObject({ state: 'ok', count: 3 });
  });

  it('keeps a chip that showed an error or needed setup, and still applies the fresh copies', () => {
    const failed: SourceStatus = { state: 'error', finishedAt: T1, message: 'The Jira scout failed' };
    const setup: SourceStatus = { state: 'needs-setup', hint: 'Log in to Jira' };
    for (const before of [failed, setup]) {
      const running = reduce(seeded(), { type: 'refresh-started', kind: 'free', sourceIds: ['jira'], at: T2 });
      const next = reduce(running, refreshed([[jiraA, { ...jiraA, title: 'A renamed' }]], T2, before));

      expect(next.sources.jira).toEqual(before);
      expect(next.list.some((r) => r.item.title === 'A renamed')).toBe(true);
    }
  });

  it('a kept outcome restores the status it carries and touches no row', () => {
    const state = seeded();
    const running = reduce(state, { type: 'refresh-started', kind: 'free', sourceIds: ['jira'], at: T2 });
    const next = reduce(running, {
      type: 'source-finished',
      sourceId: 'jira',
      outcome: { type: 'kept', status: state.sources.jira },
      at: T2,
    });

    expect(next.sources.jira).toEqual(state.sources.jira);
    expect(next.list).toBe(running.list);
  });
});

describe('ok outcome notice', () => {
  const finish = (notice: string) =>
    run(empty(), {
      type: 'source-finished',
      sourceId: 'jira',
      outcome: { type: 'ok', items: [], notice },
      at: T1,
    }).sources['jira'];

  it('sets status.notice only for a non-empty string', () => {
    expect(finish('')).not.toHaveProperty('notice');
    expect(finish('x')).toMatchObject({ state: 'ok', notice: 'x' });
  });
});
