import { BrowserWindow } from 'electron';
import type { IntakeSnapshot, TerminalEvent, TerminalWindowState } from '@shared/domain';
import type { IPC } from '@shared/ipc';

/** Payload of each main -> renderer event channel. */
export interface MainEvents {
  [IPC.intake.snapshot]: IntakeSnapshot;
  [IPC.terminals.event]: TerminalEvent;
  [IPC.terminals.window]: TerminalWindowState;
}

export function broadcast<C extends keyof MainEvents>(channel: C, payload: MainEvents[C]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}
