import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc';
import { notImplemented } from './not-implemented';

export type SettingsIpcDeps = Record<string, never>;

export function registerSettingsIpc(_deps: SettingsIpcDeps): void {
  ipcMain.handle(IPC.settings.get, () => notImplemented(IPC.settings.get));
  ipcMain.handle(IPC.settings.update, () => notImplemented(IPC.settings.update));
  ipcMain.handle(IPC.settings.setApiKey, () => notImplemented(IPC.settings.setApiKey));
  ipcMain.handle(IPC.settings.checkPrerequisites, () => notImplemented(IPC.settings.checkPrerequisites));
  ipcMain.handle(IPC.settings.pickFolder, () => notImplemented(IPC.settings.pickFolder));
}
