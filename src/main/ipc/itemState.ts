import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc';
import { notImplemented } from './not-implemented';

export type ItemStateIpcDeps = Record<string, never>;

export function registerItemStateIpc(_deps: ItemStateIpcDeps): void {
  ipcMain.handle(IPC.itemState.dismiss, () => notImplemented(IPC.itemState.dismiss));
  ipcMain.handle(IPC.itemState.snooze, () => notImplemented(IPC.itemState.snooze));
  ipcMain.handle(IPC.itemState.restore, () => notImplemented(IPC.itemState.restore));
}
