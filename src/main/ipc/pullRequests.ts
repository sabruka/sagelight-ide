import { ipcMain } from 'electron';
import { z } from 'zod';
import { MERGE_METHODS, type ItemId } from '@shared/domain';
import { IPC } from '@shared/ipc';
import type { ItemLookup, PrAnnouncer, PullRequestActions } from '../domain/ports';
import {
  announceablePullRequest,
  closablePullRequest,
  markReadyAndAnnounce,
  mergeablePullRequest,
  prAnnouncement,
  readyablePullRequest,
} from '../domain/pull-requests';
import { itemIdSchema } from '../domain/schemas';

const GH_TIMEOUT_MS = 60_000;
/** gh plus a short Claude run that posts to Slack. */
const ANNOUNCE_TIMEOUT_MS = 3 * 60_000;

const mergeSchema = z.object({ itemId: itemIdSchema, method: z.enum(MERGE_METHODS) });
const itemSchema = z.object({ itemId: itemIdSchema });
/** GitHub takes a comment of up to 65,536 characters. */
const closeSchema = z.object({ itemId: itemIdSchema, comment: z.string().trim().min(1).max(65_536).optional() });

export interface PullRequestsIpcDeps {
  items: ItemLookup;
  actions: PullRequestActions;
  announcer: PrAnnouncer;
  /** The Primary PR request channel, read when the owner confirms. */
  channel: () => string;
  /** Runs once a merge, close or mark lands, so Intake shows it. */
  changed: () => void;
}

export function registerPullRequestsIpc({ items, actions, announcer, channel, changed }: PullRequestsIpcDeps): void {
  const item = (itemId: ItemId) => {
    const found = items.get(itemId);
    if (!found) throw new Error(`No Intake item ${itemId}`);
    return found;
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
    const signal = AbortSignal.timeout(ANNOUNCE_TIMEOUT_MS);
    try {
      return await markReadyAndAnnounce({ actions, announcer, channel: channel() }, pr, signal);
    } finally {
      // After the mark lands; a refused mark changed nothing, and a refresh costs nothing.
      changed();
    }
  });

  ipcMain.handle(IPC.pullRequests.announce, async (_event, input: unknown) => {
    const { itemId } = itemSchema.parse(input);
    const pr = announceablePullRequest(item(itemId));
    const to = channel();
    if (to === '') throw new Error('No Primary PR request channel set in Settings → GitHub.');
    await announcer.announce({ channel: to, text: prAnnouncement(pr) }, AbortSignal.timeout(ANNOUNCE_TIMEOUT_MS));
  });
}
