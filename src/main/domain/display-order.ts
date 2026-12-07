import type { BumpDirection, IntakeItem, ItemId } from '@shared/domain';
import type { Assessment } from './heuristic';

/** One Intake row in display order. Its rank is its position, so there is no stored rank to go stale. */
export interface Ranked {
  readonly item: IntakeItem;
  readonly assessment: Assessment;
}

/**
 * Moves `itemId` one place among the active rows, or to the top or bottom of them when `toEdge`.
 * Hidden rows keep their slots, so a restored item comes back where it was.
 */
export function bump(
  list: readonly Ranked[],
  itemId: ItemId,
  direction: BumpDirection,
  toEdge: boolean,
  isActive: (id: ItemId) => boolean,
): readonly Ranked[] {
  const slots = list.flatMap((entry, index) => (isActive(entry.item.id) ? [index] : []));
  const active = slots.map((index) => list[index]!);
  const from = active.findIndex((entry) => entry.item.id === itemId);
  if (from === -1) return list;
  const to = toEdge ? (direction === 'up' ? 0 : active.length - 1) : from + (direction === 'up' ? -1 : 1);
  if (to < 0 || to >= active.length || to === from) return list;
  const [moved] = active.splice(from, 1);
  active.splice(to, 0, moved!);
  const next = [...list];
  slots.forEach((slot, i) => (next[slot] = active[i]!));
  return next;
}

/** Inserts `entry` (removing any row with its id) before the first row that scores lower. */
export function placeByScore(list: readonly Ranked[], entry: Ranked): readonly Ranked[] {
  const rest = list.filter((row) => row.item.id !== entry.item.id);
  const at = rest.findIndex((row) => row.assessment.score < entry.assessment.score);
  return at === -1 ? [...rest, entry] : [...rest.slice(0, at), entry, ...rest.slice(at)];
}
