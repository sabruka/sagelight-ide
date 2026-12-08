import { describe, expect, it } from 'vitest';
import type { IntakeEntry, IntakeSnapshot, ItemId } from '@shared/domain';
import { iso, makeItem } from './testing/items';
import { withPins } from './pins';

const entry = (item: IntakeEntry['item']): IntakeEntry => ({
  item,
  ranking: { rank: 1, score: 1, horizon: 'short', rationale: '' },
  visibility: { state: 'active' },
  feedback: [],
  changedSincePark: false,
  addedAt: null,
});

const snapshot = (...entries: IntakeEntry[]): IntakeSnapshot => ({
  entries,
  sources: {} as IntakeSnapshot['sources'],
  refreshing: false,
  lastRefreshedAt: null,
  rankedBy: null,
  rankingNotice: null,
});

describe('withPins', () => {
  const pr = makeItem('github-pr', 'acme/web#7');
  const ticket = makeItem('jira', 'PLAT-1');
  const alert = makeItem('alert', 'dd:1');

  it("puts the owner's pin or unpin on each row it names, and nothing on the rest", () => {
    const at = iso('2026-12-07T09:00:00Z');
    const pins = new Map<ItemId, { pinned: boolean; at: typeof at }>([
      [pr.id, { pinned: true, at }],
      [ticket.id, { pinned: false, at }],
    ]);

    const result = withPins(snapshot(entry(pr), entry(ticket), entry(alert)), pins);

    expect(result.entries.map((e) => e.pin)).toEqual([{ pinned: true, at }, { pinned: false, at }, undefined]);
  });

  it('returns the snapshot as it is when the owner pinned nothing', () => {
    const plain = snapshot(entry(pr));
    expect(withPins(plain, new Map())).toBe(plain);
  });
});
