import { ipcMain } from 'electron';
import { z } from 'zod';
import type { ItemId, SprintPerson } from '@shared/domain';
import { IPC } from '@shared/ipc';
import type { ItemLookup, TicketActions } from '../domain/ports';
import { itemIdSchema } from '../domain/schemas';
import { FLOW_STEPS, MOVE_TARGETS, type StatusTranslations } from '@shared/statuses';
import { closableTicket, movableTicket, steppableTicket } from '../domain/tickets';

/** A Claude run that posts one comment and makes one move; every ticket action gets as long. */
const CLOSE_TIMEOUT_MS = 120_000;

/** Jira takes a comment of up to 32,767 characters. */
const closeSchema = z.object({ itemId: itemIdSchema, comment: z.string().trim().min(1).max(32_767) });
/** Someone on the sprint board, or `null` for Unassigned. */
const assigneeSchema = z.object({ accountId: z.string().min(1).max(128) }).nullable();
const moveSchema = z.object({ itemId: itemIdSchema, to: z.enum(MOVE_TARGETS), assignee: assigneeSchema.optional() });
const stepSchema = z.object({ itemId: itemIdSchema, to: z.enum(FLOW_STEPS) });
const assignSchema = z.object({ itemId: itemIdSchema, assignee: assigneeSchema });
const peopleSchema = z.object({ itemId: itemIdSchema });

export interface TicketsIpcDeps {
  items: ItemLookup;
  actions: TicketActions;
  /** Hides the closed ticket now; the next Jira refresh no longer finds it. */
  closed: (itemId: ItemId) => void;
  /** Re-reads Jira, so the moved or reassigned ticket shows its new status and assignee. */
  moved: (itemId: ItemId) => void;
  /** A ticket action failed, perhaps after a partial write: re-reads the row so a retry starts from Jira's state. */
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
  // Who each ticket's sprint board showed last: Move to In QA and Assign, and Assign To…, hand the ticket to one of them
  // or to nobody (null), never anyone else.
  const boards = new Map<ItemId, readonly SprintPerson[]>();
  /** The person on the last board read with that accountId, `null` for Unassigned; else refuses. */
  const onBoard = (itemId: ItemId, key: string, assignee: { accountId: string } | null): SprintPerson | null => {
    if (assignee === null) return null;
    const person = boards.get(itemId)?.find((candidate) => candidate.accountId === assignee.accountId);
    if (!person) throw new Error(`Assign ${key} to someone on its sprint board.`);
    return person;
  };
  ipcMain.handle(IPC.tickets.sprintPeople, async (_event, input: unknown) => {
    const { itemId } = peopleSchema.parse(input);
    const item = items.get(itemId);
    if (!item) throw new Error(`No Intake item ${itemId}`);
    const sprint = typeof item.metadata.sprint === 'string' ? item.metadata.sprint : null;
    const people = await actions.sprintPeople(
      closableTicket(item, 'assigned'),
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
    if (assignee !== undefined && to !== 'in-qa') {
      throw new Error(`Assign ${item.externalId} to someone on its sprint board.`);
    }
    const person = assignee === undefined ? undefined : onBoard(itemId, item.externalId, assignee);
    const ticket = movableTicket(item, to, translations());
    await attempt(itemId, () => actions.moveTicket(ticket, to, AbortSignal.timeout(CLOSE_TIMEOUT_MS), person));
    moved(itemId);
  });
  ipcMain.handle(IPC.tickets.stepTicket, async (_event, input: unknown) => {
    const { itemId, to } = stepSchema.parse(input);
    const item = items.get(itemId);
    if (!item) throw new Error(`No Intake item ${itemId}`);
    const ticket = steppableTicket(item, to, translations());
    await attempt(itemId, () => actions.stepTicket(ticket, to, AbortSignal.timeout(CLOSE_TIMEOUT_MS)));
    moved(itemId);
  });
  ipcMain.handle(IPC.tickets.assignTicket, async (_event, input: unknown) => {
    const { itemId, assignee } = assignSchema.parse(input);
    const item = items.get(itemId);
    if (!item) throw new Error(`No Intake item ${itemId}`);
    const person = onBoard(itemId, item.externalId, assignee);
    const ticket = closableTicket(item, 'assigned');
    await attempt(itemId, () => actions.assignTicket(ticket, person, AbortSignal.timeout(CLOSE_TIMEOUT_MS)));
    moved(itemId);
  });
}
