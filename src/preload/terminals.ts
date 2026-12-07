import { ipcRenderer } from 'electron';
import { IPC, type TerminalsApi } from '@shared/ipc';
import { subscribe } from './subscribe';

export const terminals: TerminalsApi = {
  spawn: (input) => ipcRenderer.invoke(IPC.terminals.spawn, input),
  openItemInClaude: (input) => ipcRenderer.invoke(IPC.terminals.openItemInClaude, input),
  handoff: (input) => ipcRenderer.invoke(IPC.terminals.handoff, input),
  resume: (input) => ipcRenderer.invoke(IPC.terminals.resume, input),
  list: () => ipcRenderer.invoke(IPC.terminals.list),
  listPast: () => ipcRenderer.invoke(IPC.terminals.listPast),
  write: (id, data) => ipcRenderer.send(IPC.terminals.write, id, data),
  resize: (id, cols, rows) => ipcRenderer.send(IPC.terminals.resize, id, cols, rows),
  kill: (id) => ipcRenderer.invoke(IPC.terminals.kill, id),
  onEvent: (listener) => subscribe(IPC.terminals.event, listener),
};
