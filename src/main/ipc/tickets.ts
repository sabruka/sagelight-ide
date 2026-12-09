import { ipcMain } from 'electron';
import { z } from 'zod';
import type { ItemId, SprintPerson } from '@shared/domain';
import { IPC } from '@shared/ipc';
import type { ItemLookup, TicketActions } from '../domain/ports';
import { itemIdSchema } from '../domain/schemas';
import { MOVE_TARGETS, type StatusTranslations } from '@shared/statuses';
import { closableTicket, movableTicket } from '../domain/tickets';

/** A Claude run that posts one comment and makes one move. */
const CLOSE_TIMEOUT_MS = 120_000;

/** Jira takes a comment of up to 32,767 characters. */
const closeSchema = z.object({ itemId: itemIdSchema, comment: z.string().trim().min(1).max(32_767) });
const moveSchema = z.object({
  itemId: itemIdSchema,
  to: z.enum(MOVE_TARGETS),
  assignee: z.object({ accountId: z.string().min(1).max(128) }).optional(),
});
const peopleSchema = z.object({ itemId: itemIdSchema });

export interface TicketsIpcDeps {
  items: ItemLookup;
  actions: TicketActions;
  /** Hides the closed ticket now; the next Jira refresh no longer finds it. */
  closed: (itemId: ItemId) => void;
  /** Re-reads Jira, so the moved ticket shows its new status. */
  moved: (itemId: ItemId) => void;
  /** A move or Won't Do failed, perhaps after a partial write: re-reads the row so a retry starts from Jira's state. */
  failed: (itemId: ItemId) => void;
  translations: () => StatusTranslations;
}

export function registerTicketsIpc({ items, actions, closed, moved, failed, translations }: TicketsIpcDeps): void {
  /** Runs a ticket action; on failure, re-reads the row and rethrows the original error unchanged. */
  const attempt = async (itemId: ItemId, action: () => Promise<void>): Promise<void> => {
    try {
      await action();
    } catch (error) {
      failed(itemId);
      throw error;
    }
  };
  // Who each ticket's sprint board showed last: Move to In QA and Assign hands the ticket to one of them, nobody else.
  const boards = new Map<ItemId, readonly SprintPerson[]>();
  ipcMain.handle(IPC.tickets.sprintPeople, async (_event, input: unknown) => {
    const { itemId } = peopleSchema.parse(input);
    const item = items.get(itemId);
    if (!item) throw new Error(`No Intake item ${itemId}`);
    const sprint = typeof item.metadata.sprint === 'string' ? item.metadata.sprint : null;
    const people = await actions.sprintPeople(
      movableTicket(item, 'in-qa', translations()),
      sprint,
      AbortSignal.timeout(CLOSE_TIMEOUT_MS),
    );
    boards.set(itemId, people);
    return people;
  });
  ipcMain.handle(IPC.tickets.closeWontDo, async (_event, input: unknown) => {
    const { itemId, comment } = closeSchema.parse(input);
    const item = items.get(itemId);
    if (!item) throw new Error(`No Intake item ${itemId}`);
    const ticket = closableTicket(item);
    await attempt(itemId, () => actions.closeWontDo(ticket, comment, AbortSignal.timeout(CLOSE_TIMEOUT_MS)));
    closed(itemId);
  });
  ipcMain.handle(IPC.tickets.moveTicket, async (_event, input: unknown) => {
    const { itemId, to, assignee } = moveSchema.parse(input);
    const item = items.get(itemId);
    if (!item) throw new Error(`No Intake item ${itemId}`);
    const person = assignee && boards.get(itemId)?.find((candidate) => candidate.accountId === assignee.accountId);
    if (assignee && (to !== 'in-qa' || !person)) {
      throw new Error(`Assign ${item.externalId} to someone on its sprint board.`);
    }
    const ticket = movableTicket(item, to, translations());
    await attempt(itemId, () =>
      actions.moveTicket(ticket, to, AbortSignal.timeout(CLOSE_TIMEOUT_MS), person || undefined),
    );
    moved(itemId);
  });
}
