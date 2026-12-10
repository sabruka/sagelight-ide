import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemId, SprintPerson } from '@shared/domain';
import { IPC } from '@shared/ipc';
import { DEFAULT_STATUS_TRANSLATIONS } from '@shared/statuses';
import type { TicketActions } from '../domain/ports';
import { makeItem } from '../domain/testing/items';
import { registerTicketsIpc } from './tickets';

const handlers = new Map<string, (event: unknown, input: unknown) => Promise<unknown>>();
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, input: unknown) => Promise<unknown>) =>
      handlers.set(channel, handler),
  },
}));

const url = 'https://acme.atlassian.net/browse/GG-1';
const item = makeItem('jira', 'GG-1', { url, metadata: { status: 'In Review' } });
const todo = makeItem('jira', 'GG-2', {
  url: 'https://acme.atlassian.net/browse/GG-2',
  metadata: { status: 'To Do', sprint: 'GG 42' },
});
const ana: SprintPerson = { accountId: 'acct-ana', displayName: 'Ana Ortiz' };

function setup(actions: Partial<TicketActions>) {
  const calls: [string, ItemId][] = [];
  registerTicketsIpc({
    items: { get: (id) => [item, todo].find((candidate) => candidate.id === id) ?? null },
    actions: {
      moveTicket: async () => undefined,
      closeWontDo: async () => undefined,
      sprintPeople: async () => [],
      assignTicket: async () => undefined,
      stepTicket: async () => undefined,
      ...actions,
    },
    closed: (id) => void calls.push(['closed', id]),
    moved: (id) => void calls.push(['moved', id]),
    failed: (id) => void calls.push(['failed', id]),
    translations: () => DEFAULT_STATUS_TRANSLATIONS,
  });
  const call = (channel: string, input: unknown) => handlers.get(channel)!({}, input);
  return { calls, call };
}

describe('the tickets IPC', () => {
  beforeEach(() => handlers.clear());

  it('steps a ticket one step forward or back, then re-reads it, and refuses a step two away or off the flow', async () => {
    const steps: unknown[] = [];
    const t = setup({ stepTicket: async (ticket, to) => void steps.push([ticket.key, to]) });

    await t.call(IPC.tickets.stepTicket, { itemId: todo.id, to: 'selected' });
    await t.call(IPC.tickets.stepTicket, { itemId: item.id, to: 'in-progress' });
    await expect(t.call(IPC.tickets.stepTicket, { itemId: todo.id, to: 'in-progress' })).rejects.toThrow(
      'GG-2 is To Do, one step too far to move to In Development.',
    );
    await expect(t.call(IPC.tickets.stepTicket, { itemId: todo.id, to: 'wont-do' })).rejects.toThrow();

    expect(steps).toEqual([
      ['GG-2', 'selected'],
      ['GG-1', 'in-progress'],
    ]);
    expect(t.calls).toEqual([
      ['moved', todo.id],
      ['moved', item.id],
    ]);
  });

  it('re-reads the row when a move fails part-way, and passes the original error on unchanged', async () => {
    const partial = new Error('Moved GG-1 to In QA, but could not assign it to Ana Ortiz: Jira answered 400');
    const t = setup({ moveTicket: async () => Promise.reject(partial) });

    const error = await t.call(IPC.tickets.moveTicket, { itemId: item.id, to: 'in-qa' }).catch((e: unknown) => e);

    expect(error).toBe(partial);
    expect(t.calls).toEqual([['failed', item.id]]);
  });

  it("re-reads the row when Won't Do fails part-way, and passes the original error on unchanged", async () => {
    const partial = new Error("Commented on GG-1, but could not move it to Won't Do: Jira answered 400");
    const t = setup({ closeWontDo: async () => Promise.reject(partial) });

    const error = await t
      .call(IPC.tickets.closeWontDo, { itemId: item.id, comment: 'Not needed' })
      .catch((e: unknown) => e);

    expect(error).toBe(partial);
    expect(t.calls).toEqual([['failed', item.id]]);
  });

  it('only reports the move or the close when the action succeeds', async () => {
    const t = setup({});
    await t.call(IPC.tickets.moveTicket, { itemId: item.id, to: 'in-qa' });
    await t.call(IPC.tickets.closeWontDo, { itemId: item.id, comment: 'Not needed' });
    expect(t.calls).toEqual([
      ['moved', item.id],
      ['closed', item.id],
    ]);
  });

  it('reads the sprint board of a Jira ticket in any status', async () => {
    const reads: unknown[][] = [];
    const t = setup({ sprintPeople: async (...args) => (reads.push(args), [ana]) });

    expect(await t.call(IPC.tickets.sprintPeople, { itemId: todo.id })).toEqual([ana]);
    expect(reads[0]?.slice(0, 2)).toEqual([{ key: 'GG-2', site: 'acme.atlassian.net', title: todo.title }, 'GG 42']);
  });

  describe('assignTicket', () => {
    it('assigns to someone on the last board read, then re-reads the row', async () => {
      const assigned: unknown[][] = [];
      const t = setup({
        sprintPeople: async () => [ana],
        assignTicket: async (...args) => void assigned.push(args),
      });
      await t.call(IPC.tickets.sprintPeople, { itemId: todo.id });

      await t.call(IPC.tickets.assignTicket, { itemId: todo.id, assignee: { accountId: 'acct-ana' } });

      expect(assigned[0]?.slice(0, 2)).toEqual([{ key: 'GG-2', site: 'acme.atlassian.net', title: todo.title }, ana]);
      expect(assigned[0]?.[2]).toBeInstanceOf(AbortSignal);
      expect(t.calls).toEqual([['moved', todo.id]]);
    });

    it('refuses someone not on the last board read, or with no board read', async () => {
      const assigned: unknown[][] = [];
      const t = setup({ sprintPeople: async () => [ana], assignTicket: async (...args) => void assigned.push(args) });

      await expect(
        t.call(IPC.tickets.assignTicket, { itemId: item.id, assignee: { accountId: 'acct-ana' } }),
      ).rejects.toThrow('Assign GG-1 to someone on its sprint board.');
      await t.call(IPC.tickets.sprintPeople, { itemId: item.id });
      await expect(
        t.call(IPC.tickets.assignTicket, { itemId: item.id, assignee: { accountId: 'acct-sam' } }),
      ).rejects.toThrow('Assign GG-1 to someone on its sprint board.');

      expect(assigned).toEqual([]);
      expect(t.calls).toEqual([]);
    });

    it('unassigns without a board read', async () => {
      const assigned: unknown[][] = [];
      const t = setup({ assignTicket: async (...args) => void assigned.push(args) });

      await t.call(IPC.tickets.assignTicket, { itemId: todo.id, assignee: null });

      expect(assigned[0]?.slice(0, 2)).toEqual([{ key: 'GG-2', site: 'acme.atlassian.net', title: todo.title }, null]);
      expect(t.calls).toEqual([['moved', todo.id]]);
    });

    it('re-reads the row when the assignment fails, and passes the original error on unchanged', async () => {
      const failure = new Error('Jira answered 400');
      const t = setup({ assignTicket: async () => Promise.reject(failure) });

      const error = await t
        .call(IPC.tickets.assignTicket, { itemId: todo.id, assignee: null })
        .catch((e: unknown) => e);

      expect(error).toBe(failure);
      expect(t.calls).toEqual([['failed', todo.id]]);
    });
  });

  it('moves to In QA and clears the assignee when assigned to Unassigned, and nowhere else', async () => {
    const moves: unknown[][] = [];
    const t = setup({ moveTicket: async (...args) => void moves.push(args) });

    await t.call(IPC.tickets.moveTicket, { itemId: item.id, to: 'in-qa', assignee: null });
    await expect(t.call(IPC.tickets.moveTicket, { itemId: item.id, to: 'done', assignee: null })).rejects.toThrow(
      'Assign GG-1 to someone on its sprint board.',
    );
    await t.call(IPC.tickets.moveTicket, { itemId: item.id, to: 'in-qa' });

    expect(moves.map((args) => [args[1], args[3]])).toEqual([
      ['in-qa', null],
      ['in-qa', undefined],
    ]);
  });
});
