import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc';
import { notImplemented } from './not-implemented';

export type FeedbackIpcDeps = Record<string, never>;

export function registerFeedbackIpc(_deps: FeedbackIpcDeps): void {
  ipcMain.handle(IPC.feedback.bump, () => notImplemented(IPC.feedback.bump));
  ipcMain.handle(IPC.feedback.list, () => notImplemented(IPC.feedback.list));
  ipcMain.handle(IPC.feedback.setActive, () => notImplemented(IPC.feedback.setActive));
  ipcMain.handle(IPC.feedback.remove, () => notImplemented(IPC.feedback.remove));
}
