import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemId } from '@shared/domain';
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

function setup(actions: Partial<TicketActions>) {
  const calls: [string, ItemId][] = [];
  registerTicketsIpc({
    items: { get: (id) => (id === item.id ? item : null) },
    actions: {
      moveTicket: async () => undefined,
      closeWontDo: async () => undefined,
      sprintPeople: async () => [],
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
});
