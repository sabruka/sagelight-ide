import { ipcMain } from 'electron';
import { z } from 'zod';
import { MERGE_METHODS, type ItemId } from '@shared/domain';
import { IPC, type ReviewRequestCopied } from '@shared/ipc';
import type { Clipboard, ItemLookup, PullRequestActions } from '../domain/ports';
import {
  closablePullRequest,
  mergeablePullRequest,
  readyablePullRequest,
  reviewablePullRequest,
  reviewRequestMessage,
  type PullRequest,
} from '../domain/pull-requests';
import { itemIdSchema } from '../domain/schemas';

const GH_TIMEOUT_MS = 60_000;

const mergeSchema = z.object({ itemId: itemIdSchema, method: z.enum(MERGE_METHODS) });
const itemSchema = z.object({ itemId: itemIdSchema });
/** GitHub takes a comment of up to 65,536 characters. */
const closeSchema = z.object({ itemId: itemIdSchema, comment: z.string().trim().min(1).max(65_536).optional() });

export interface PullRequestsIpcDeps {
  items: ItemLookup;
  actions: PullRequestActions;
  clipboard: Clipboard;
  /** The Primary PR request channel, named so the owner knows where to paste. */
  channel: () => string;
  /** Runs once a merge, close or mark lands, so Intake shows it. */
  changed: () => void;
}

export function registerPullRequestsIpc({ items, actions, clipboard, channel, changed }: PullRequestsIpcDeps): void {
  const item = (itemId: ItemId) => {
    const found = items.get(itemId);
    if (!found) throw new Error(`No Intake item ${itemId}`);
    return found;
  };
  const copyReviewRequest = async (pr: PullRequest): Promise<ReviewRequestCopied> => {
    await clipboard.write(reviewRequestMessage(pr));
    return { channel: channel() };
  };

  ipcMain.handle(IPC.pullRequests.merge, async (_event, input: unknown) => {
    const { itemId, method } = mergeSchema.parse(input);
    await actions.merge(mergeablePullRequest(item(itemId), method), method, AbortSignal.timeout(GH_TIMEOUT_MS));
    changed();
  });

  ipcMain.handle(IPC.pullRequests.close, async (_event, input: unknown) => {
    const { itemId, comment } = closeSchema.parse(input);
    await actions.close(closablePullRequest(item(itemId)), AbortSignal.timeout(GH_TIMEOUT_MS), comment);
    changed();
  });

  ipcMain.handle(IPC.pullRequests.markReady, async (_event, input: unknown) => {
    const { itemId } = itemSchema.parse(input);
    const pr = readyablePullRequest(item(itemId));
    try {
      await actions.markReady(pr, AbortSignal.timeout(GH_TIMEOUT_MS));
    } finally {
      // After the mark lands; a refused mark changed nothing, and a refresh costs nothing.
      changed();
    }
    return copyReviewRequest(pr);
  });

  ipcMain.handle(IPC.pullRequests.copyReviewRequest, async (_event, input: unknown) => {
    const { itemId } = itemSchema.parse(input);
    return copyReviewRequest(reviewablePullRequest(item(itemId)));
  });
}
