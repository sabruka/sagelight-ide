import { ipcMain } from 'electron';
import { z } from 'zod';
import { MERGE_METHODS } from '@shared/domain';
import { IPC } from '@shared/ipc';
import type { ItemLookup, PullRequestMerger } from '../domain/ports';
import { itemIdSchema } from '../domain/schemas';

const MERGE_TIMEOUT_MS = 60_000;

const mergeSchema = z.object({ itemId: itemIdSchema, method: z.enum(MERGE_METHODS) });

export interface PullRequestsIpcDeps {
  items: ItemLookup;
  merger: PullRequestMerger;
  /** Runs once a merge lands, so the merged PR leaves the inbox. */
  merged: () => void;
}

export function registerPullRequestsIpc({ items, merger, merged }: PullRequestsIpcDeps): void {
  ipcMain.handle(IPC.pullRequests.merge, async (_event, input: unknown) => {
    const { itemId, method } = mergeSchema.parse(input);
    const item = items.get(itemId);
    if (!item) throw new Error(`No inbox item ${itemId}`);
    await merger.merge(item, method, AbortSignal.timeout(MERGE_TIMEOUT_MS));
    merged();
  });
}
