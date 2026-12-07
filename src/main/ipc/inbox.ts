import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc';
import type { InboxService } from '../domain/inbox-service';
import { itemIdSchema } from '../domain/schemas';
import { desktop } from '../platform/desktop';

export interface InboxIpcDeps {
  inbox: Pick<InboxService, 'snapshot' | 'refresh' | 'get'>;
}

export function registerInboxIpc({ inbox }: InboxIpcDeps): void {
  ipcMain.handle(IPC.inbox.getSnapshot, () => inbox.snapshot());
  ipcMain.handle(IPC.inbox.refresh, () => inbox.refresh());
  ipcMain.handle(IPC.inbox.openExternal, async (_event, rawItemId: unknown) => {
    const item = inbox.get(itemIdSchema.parse(rawItemId));
    if (!item) throw new Error(`No inbox item ${String(rawItemId)}`);
    const { protocol } = new URL(item.url);
    if (protocol !== 'https:' && protocol !== 'http:') throw new Error(`Refusing to open a ${protocol} link`);
    await desktop.openExternal(item.url);
  });
}
