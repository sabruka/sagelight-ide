// The row Intake selects when it next opens, so another view, such as the Factory, can send the owner to an item's
// row. Module state, because Intake is not mounted while another tab shows.

import type { ItemId } from '@shared/domain';

let shown: ItemId | null = null;

/** Selects the item's row the next time Intake opens. */
export function showInIntake(id: ItemId): void {
  shown = id;
}

/** The row another view asked Intake to open on, or null. It stands until Intake forgets it. */
export const shownInIntake = (): ItemId | null => shown;

/** Intake has opened on the row asked for. */
export function forgetShownInIntake(): void {
  shown = null;
}
