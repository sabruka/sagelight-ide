import { ipcMain } from 'electron';
import { z } from 'zod';
import { MERGE_METHODS, type ItemId } from '@shared/domain';
import { IPC } from '@shared/ipc';
import type { ItemLookup, PullRequestActions } from '../domain/ports';
import { closablePullRequest, mergeablePullRequest } from '../domain/pull-requests';
import { itemIdSchema } from '../domain/schemas';

const GH_TIMEOUT_MS = 60_000;

const mergeSchema = z.object({ itemId: itemIdSchema, method: z.enum(MERGE_METHODS) });
const closeSchema = z.object({ itemId: itemIdSchema });

export interface PullRequestsIpcDeps {
  items: ItemLookup;
  actions: PullRequestActions;
  /** Runs once a merge or close lands, so the PR leaves the inbox. */
  changed: () => void;
}

export function registerPullRequestsIpc({ items, actions, changed }: PullRequestsIpcDeps): void {
  const item = (itemId: ItemId) => {
    const found = items.get(itemId);
    if (!found) throw new Error(`No inbox item ${itemId}`);
    return found;
  };

  ipcMain.handle(IPC.pullRequests.merge, async (_event, input: unknown) => {
    const { itemId, method } = mergeSchema.parse(input);
    await actions.merge(mergeablePullRequest(item(itemId), method), method, AbortSignal.timeout(GH_TIMEOUT_MS));
    changed();
  });

  ipcMain.handle(IPC.pullRequests.close, async (_event, input: unknown) => {
    const { itemId } = closeSchema.parse(input);
    await actions.close(closablePullRequest(item(itemId)), AbortSignal.timeout(GH_TIMEOUT_MS));
    changed();
  });
}
