import type { Horizon, IntakeEntry, IntakeSnapshot, ItemKind } from '@shared/domain';

export interface IntakeFilters {
  kind: ItemKind | 'all';
  horizon: Horizon | 'all';
  /** True lists parked and snoozed entries; false lists only active ones. */
  hidden: boolean;
}

export const DEFAULT_FILTERS: IntakeFilters = { kind: 'all', horizon: 'all', hidden: false };

export const isHidden = (entry: IntakeEntry): boolean => entry.visibility.state !== 'active';

/** Entries the list shows, in snapshot (display) order. */
export function selectVisibleEntries(snapshot: IntakeSnapshot, filters: IntakeFilters): readonly IntakeEntry[] {
  return snapshot.entries.filter(
    (entry) =>
      isHidden(entry) === filters.hidden &&
      (filters.kind === 'all' || entry.item.kind === filters.kind) &&
      (filters.horizon === 'all' || entry.ranking.horizon === filters.horizon),
  );
}

export const countHidden = (snapshot: IntakeSnapshot): number => snapshot.entries.filter(isHidden).length;
