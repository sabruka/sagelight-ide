import type { Horizon, InboxEntry, InboxSnapshot, ItemKind } from '@shared/domain';

export interface InboxFilters {
  kind: ItemKind | 'all';
  horizon: Horizon | 'all';
  /** True lists parked and snoozed entries; false lists only active ones. */
  hidden: boolean;
}

export const DEFAULT_FILTERS: InboxFilters = { kind: 'all', horizon: 'all', hidden: false };

export const isHidden = (entry: InboxEntry): boolean => entry.visibility.state !== 'active';

/** Entries the list shows, in snapshot (display) order. */
export function selectVisibleEntries(snapshot: InboxSnapshot, filters: InboxFilters): readonly InboxEntry[] {
  return snapshot.entries.filter(
    (entry) =>
      isHidden(entry) === filters.hidden &&
      (filters.kind === 'all' || entry.item.kind === filters.kind) &&
      (filters.horizon === 'all' || entry.ranking.horizon === filters.horizon),
  );
}

export const countHidden = (snapshot: InboxSnapshot): number => snapshot.entries.filter(isHidden).length;
