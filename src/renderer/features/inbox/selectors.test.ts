import { describe, expect, it } from 'vitest';
import type { IsoDate } from '@shared/domain';
import { countHidden, DEFAULT_FILTERS, selectVisibleEntries } from './selectors';
import { testEntry, testSnapshot } from './test-entries';

const at = '2026-12-07T10:00:00.000Z' as IsoDate;

const snapshot = testSnapshot([
  testEntry('jira', 'PLAT-1', { ranking: { horizon: 'short' } }),
  testEntry('github-pr', 'web#2', { ranking: { horizon: 'long' } }),
  testEntry('slack', 'C1-3', { visibility: { state: 'parked', at, reason: null, fingerprint: 'x' } }),
  testEntry('jira', 'PLAT-4', { ranking: { horizon: 'long' } }),
  testEntry('github-issue', 'api#5', { visibility: { state: 'snoozed', at, until: at } }),
]);

const ids = (entries: ReturnType<typeof selectVisibleEntries>) => entries.map((entry) => entry.item.externalId);

describe('selectVisibleEntries', () => {
  it('shows only active entries by default, in snapshot order', () => {
    expect(ids(selectVisibleEntries(snapshot, DEFAULT_FILTERS))).toEqual(['PLAT-1', 'web#2', 'PLAT-4']);
  });

  it('shows parked and snoozed entries, and only those, under Hidden', () => {
    expect(ids(selectVisibleEntries(snapshot, { ...DEFAULT_FILTERS, hidden: true }))).toEqual(['C1-3', 'api#5']);
  });

  it('filters by kind', () => {
    expect(ids(selectVisibleEntries(snapshot, { ...DEFAULT_FILTERS, kind: 'jira' }))).toEqual(['PLAT-1', 'PLAT-4']);
  });

  it('filters by horizon', () => {
    expect(ids(selectVisibleEntries(snapshot, { ...DEFAULT_FILTERS, horizon: 'long' }))).toEqual(['web#2', 'PLAT-4']);
  });

  it('combines every filter', () => {
    const filters = { kind: 'jira', horizon: 'long', hidden: false } as const;
    expect(ids(selectVisibleEntries(snapshot, filters))).toEqual(['PLAT-4']);
    expect(ids(selectVisibleEntries(snapshot, { ...filters, hidden: true }))).toEqual([]);
  });
});

describe('countHidden', () => {
  it('counts parked and snoozed entries', () => {
    expect(countHidden(snapshot)).toBe(2);
  });
});
