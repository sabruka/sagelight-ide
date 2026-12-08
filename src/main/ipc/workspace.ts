import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC } from '@shared/ipc';
import type { Workspace } from '../infra/workspace/workspace';

const id = z.string().min(1).max(200);
const size = z.number().int().min(2).max(1000);
// One write is a keystroke or a paste; a larger one is not the owner typing.
const data = z.string().max(1024 * 1024);

export interface WorkspaceIpcDeps {
  workspace: Workspace;
}

export function registerWorkspaceIpc({ workspace }: WorkspaceIpcDeps): void {
  ipcMain.handle(IPC.workspace.snapshot, () => workspace.snapshot());
  ipcMain.handle(IPC.workspace.attach, (_event, terminalId: unknown) => workspace.attach(id.parse(terminalId)));
  ipcMain.handle(IPC.workspace.addShell, (_event, spaceId: unknown) => workspace.addShell(id.parse(spaceId)));
  ipcMain.handle(IPC.workspace.resume, (_event, spaceId: unknown) => workspace.resume(id.parse(spaceId)));
  ipcMain.handle(IPC.workspace.closeTab, (_event, terminalId: unknown) => workspace.closeTab(id.parse(terminalId)));
  ipcMain.handle(IPC.workspace.closeSpace, (_event, spaceId: unknown) => workspace.closeSpace(id.parse(spaceId)));
  // Fire-and-forget: keystrokes and resizes need no answer, and a bad one is dropped.
  ipcMain.on(IPC.workspace.write, (_event, terminalId: unknown, input: unknown) => {
    const parsed = z.tuple([id, data]).safeParse([terminalId, input]);
    if (parsed.success) workspace.write(...parsed.data);
  });
  ipcMain.on(IPC.workspace.resize, (_event, terminalId: unknown, cols: unknown, rows: unknown) => {
    const parsed = z.tuple([id, size, size]).safeParse([terminalId, cols, rows]);
    if (parsed.success) workspace.resize(...parsed.data);
  });
}
