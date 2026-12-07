import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc';
import { notImplemented } from './not-implemented';

export type InboxIpcDeps = Record<string, never>;

export function registerInboxIpc(_deps: InboxIpcDeps): void {
  ipcMain.handle(IPC.inbox.getSnapshot, () => notImplemented(IPC.inbox.getSnapshot));
  ipcMain.handle(IPC.inbox.refresh, () => notImplemented(IPC.inbox.refresh));
  ipcMain.handle(IPC.inbox.openExternal, () => notImplemented(IPC.inbox.openExternal));
}
