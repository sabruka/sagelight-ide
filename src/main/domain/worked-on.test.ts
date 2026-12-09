import { describe, expect, it } from 'vitest';
import type { IntakeSnapshot, ItemId } from '@shared/domain';
import { makeItem } from './testing/items';
import { underwayTickets, withWorkedOn } from './worked-on';

const entry = (item: ReturnType<typeof makeItem>) => ({
  item,
  ranking: { rank: 1, score: 50, horizon: 'short' as const, rationale: 'invented' },
  visibility: { state: 'active' as const },
  feedback: [],
  changedSincePark: false,
  addedAt: null,
});
const snapshot = (...items: ReturnType<typeof makeItem>[]) =>
  ({ entries: items.map(entry) }) as unknown as IntakeSnapshot;

const mine = makeItem('jira', 'PLAT-1', { metadata: { status: 'In Progress', assignment: 'assigned' } });
const bens = makeItem('jira', 'PLAT-2', { metadata: { status: 'In QA', assignment: 'assigned', assignedTo: 'Ben' } });
const notStarted = makeItem('jira', 'PLAT-3', { metadata: { status: 'To Do', assignment: 'assigned' } });
const done = makeItem('jira', 'PLAT-4', { metadata: { status: 'Done', assignment: 'assigned' } });
const pr = makeItem('github-pr', 'acme/web#1', { metadata: { role: 'author' } });

describe('underwayTickets', () => {
  it('names only the started, unfinished tickets the owner holds', () => {
    expect(underwayTickets(snapshot(mine, bens, notStarted, done, pr))).toEqual([mine.id]);
  });
});

describe('withWorkedOn', () => {
  it('marks the rows worked on and leaves the rest alone', () => {
    const joined = withWorkedOn(snapshot(mine, bens), new Set<ItemId>([bens.id]));

    expect(joined.entries.map((e) => e.workedOn)).toEqual([undefined, true]);
  });
});
