import type { IntakeSnapshot, ItemId } from '@shared/domain';
import { ownTicketUnderway } from '@shared/tickets';

/** The tickets in the snapshot the owner is working on now, to remember after they move to someone else. */
export const underwayTickets = (snapshot: IntakeSnapshot): ItemId[] =>
  snapshot.entries.flatMap(({ item }) => (ownTicketUnderway(item) ? [item.id] : []));

/** Each row the owner has worked on gets `workedOn`. Joined as the snapshot goes out, like pins. */
export function withWorkedOn(snapshot: IntakeSnapshot, workedOn: ReadonlySet<ItemId>): IntakeSnapshot {
  if (workedOn.size === 0) return snapshot;
  return {
    ...snapshot,
    entries: snapshot.entries.map((entry) => (workedOn.has(entry.item.id) ? { ...entry, workedOn: true } : entry)),
  };
}
