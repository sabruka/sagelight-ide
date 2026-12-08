import { BrowserWindow } from 'electron';
import type { IntakeSnapshot, WorkspaceSnapshot } from '@shared/domain';
import type { IPC } from '@shared/ipc';

/** Payload of each main -> renderer event channel. */
export interface MainEvents {
  [IPC.intake.snapshot]: IntakeSnapshot;
  [IPC.workspace.changed]: WorkspaceSnapshot;
  [IPC.workspace.data]: { terminalId: string; data: string };
  [IPC.workspace.reveal]: string;
}

export function broadcast<C extends keyof MainEvents>(channel: C, payload: MainEvents[C]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}
