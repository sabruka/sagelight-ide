import { ipcMain } from 'electron';
import { z } from 'zod';
import type { ItemId } from '@shared/domain';
import { IPC } from '@shared/ipc';
import type { ItemLookup, TicketActions } from '../domain/ports';
import { itemIdSchema } from '../domain/schemas';
import { MOVE_TARGETS, type StatusTranslations } from '@shared/statuses';
import { closableTicket, movableTicket } from '../domain/tickets';

/** A Claude run that posts one comment and makes one move. */
const CLOSE_TIMEOUT_MS = 120_000;

/** Jira takes a comment of up to 32,767 characters. */
const closeSchema = z.object({ itemId: itemIdSchema, comment: z.string().trim().min(1).max(32_767) });
const moveSchema = z.object({ itemId: itemIdSchema, to: z.enum(MOVE_TARGETS) });

export interface TicketsIpcDeps {
  items: ItemLookup;
  actions: TicketActions;
  /** Hides the closed ticket now; the next Jira refresh no longer finds it. */
  closed: (itemId: ItemId) => void;
  /** Re-reads Jira, so the moved ticket shows its new status. */
  moved: () => void;
  translations: () => StatusTranslations;
}

export function registerTicketsIpc({ items, actions, closed, moved, translations }: TicketsIpcDeps): void {
  ipcMain.handle(IPC.tickets.closeWontDo, async (_event, input: unknown) => {
    const { itemId, comment } = closeSchema.parse(input);
    const item = items.get(itemId);
    if (!item) throw new Error(`No Intake item ${itemId}`);
    await actions.closeWontDo(closableTicket(item), comment, AbortSignal.timeout(CLOSE_TIMEOUT_MS));
    closed(itemId);
  });
  ipcMain.handle(IPC.tickets.moveTicket, async (_event, input: unknown) => {
    const { itemId, to } = moveSchema.parse(input);
    const item = items.get(itemId);
    if (!item) throw new Error(`No Intake item ${itemId}`);
    await actions.moveTicket(movableTicket(item, to, translations()), to, AbortSignal.timeout(CLOSE_TIMEOUT_MS));
    moved();
  });
}
