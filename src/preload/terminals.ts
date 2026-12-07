import { ipcRenderer } from 'electron';
import { IPC, type TerminalsApi } from '@shared/ipc';
import { subscribe } from './subscribe';

export const terminals: TerminalsApi = {
  spawn: (input) => ipcRenderer.invoke(IPC.terminals.spawn, input),
  pickUp: (input) => ipcRenderer.invoke(IPC.terminals.pickUp, input),
  handoff: (input) => ipcRenderer.invoke(IPC.terminals.handoff, input),
  list: () => ipcRenderer.invoke(IPC.terminals.list),
  write: (id, data) => ipcRenderer.send(IPC.terminals.write, id, data),
  resize: (id, cols, rows) => ipcRenderer.send(IPC.terminals.resize, id, cols, rows),
  kill: (id) => ipcRenderer.invoke(IPC.terminals.kill, id),
  onEvent: (listener) => subscribe(IPC.terminals.event, listener),
  showWindow: () => ipcRenderer.invoke(IPC.terminals.showWindow),
  windowState: () => ipcRenderer.invoke(IPC.terminals.windowState),
  onWindowState: (listener) => subscribe(IPC.terminals.window, listener),
};
