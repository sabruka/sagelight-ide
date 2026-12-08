import { ipcMain } from 'electron';
import { z } from 'zod';
import type { ItemId } from '@shared/domain';
import { IPC } from '@shared/ipc';
import type { ItemLookup, TicketActions } from '../domain/ports';
import { itemIdSchema } from '../domain/schemas';
import { closableTicket } from '../domain/tickets';

/** A Claude run that posts one comment and makes one move. */
const CLOSE_TIMEOUT_MS = 120_000;

/** Jira takes a comment of up to 32,767 characters. */
const closeSchema = z.object({ itemId: itemIdSchema, comment: z.string().trim().min(1).max(32_767) });

export interface TicketsIpcDeps {
  items: ItemLookup;
  actions: TicketActions;
  /** Hides the closed ticket now; the next Jira refresh no longer finds it. */
  closed: (itemId: ItemId) => void;
}

export function registerTicketsIpc({ items, actions, closed }: TicketsIpcDeps): void {
  ipcMain.handle(IPC.tickets.closeWontDo, async (_event, input: unknown) => {
    const { itemId, comment } = closeSchema.parse(input);
    const item = items.get(itemId);
    if (!item) throw new Error(`No Intake item ${itemId}`);
    await actions.closeWontDo(closableTicket(item), comment, AbortSignal.timeout(CLOSE_TIMEOUT_MS));
    closed(itemId);
  });
}
