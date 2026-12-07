import { BrowserWindow } from 'electron';
import type { AgentFile, InboxSnapshot, TerminalEvent } from '@shared/domain';
import type { IPC } from '@shared/ipc';

/** Payload of each main -> renderer event channel. */
export interface MainEvents {
  [IPC.inbox.snapshot]: InboxSnapshot;
  [IPC.terminals.event]: TerminalEvent;
  [IPC.agents.changed]: readonly AgentFile[];
}

export function broadcast<C extends keyof MainEvents>(channel: C, payload: MainEvents[C]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}
