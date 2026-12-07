import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc';
import { notImplemented } from './not-implemented';

export type AgentsIpcDeps = Record<string, never>;

export function registerAgentsIpc(_deps: AgentsIpcDeps): void {
  ipcMain.handle(IPC.agents.list, () => notImplemented(IPC.agents.list));
  ipcMain.handle(IPC.agents.save, () => notImplemented(IPC.agents.save));
  ipcMain.handle(IPC.agents.remove, () => notImplemented(IPC.agents.remove));
  ipcMain.handle(IPC.agents.revealFolder, () => notImplemented(IPC.agents.revealFolder));
}
