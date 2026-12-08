import type { IntakeSnapshot, ItemId, OwnerPin } from '@shared/domain';

/**
 * Each row the owner pinned or unpinned gets `pin`. Joined as the snapshot goes out, like review requests, so it
 * never changes an item's fingerprint or its ranking.
 */
export function withPins(snapshot: IntakeSnapshot, pins: ReadonlyMap<ItemId, OwnerPin>): IntakeSnapshot {
  if (pins.size === 0) return snapshot;
  return {
    ...snapshot,
    entries: snapshot.entries.map((entry) => {
      const pin = pins.get(entry.item.id);
      return pin === undefined ? entry : { ...entry, pin };
    }),
  };
}
