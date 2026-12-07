import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc';
import { notImplemented } from './not-implemented';

export type TerminalsIpcDeps = Record<string, never>;

export function registerTerminalsIpc(_deps: TerminalsIpcDeps): void {
  ipcMain.handle(IPC.terminals.spawn, () => notImplemented(IPC.terminals.spawn));
  ipcMain.handle(IPC.terminals.openItemInClaude, () => notImplemented(IPC.terminals.openItemInClaude));
  ipcMain.handle(IPC.terminals.handoff, () => notImplemented(IPC.terminals.handoff));
  ipcMain.handle(IPC.terminals.resume, () => notImplemented(IPC.terminals.resume));
  ipcMain.handle(IPC.terminals.list, () => notImplemented(IPC.terminals.list));
  ipcMain.handle(IPC.terminals.listPast, () => notImplemented(IPC.terminals.listPast));
  ipcMain.on(IPC.terminals.write, () => notImplemented(IPC.terminals.write));
  ipcMain.on(IPC.terminals.resize, () => notImplemented(IPC.terminals.resize));
  ipcMain.handle(IPC.terminals.kill, () => notImplemented(IPC.terminals.kill));
}
