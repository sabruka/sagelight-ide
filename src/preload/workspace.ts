import { ipcRenderer } from 'electron';
import { IPC, type WorkspaceApi } from '@shared/ipc';
import { subscribe } from './subscribe';

export const workspace: WorkspaceApi = {
  snapshot: () => ipcRenderer.invoke(IPC.workspace.snapshot),
  attach: (terminalId) => ipcRenderer.invoke(IPC.workspace.attach, terminalId),
  addShell: (spaceId) => ipcRenderer.invoke(IPC.workspace.addShell, spaceId),
  resume: (spaceId) => ipcRenderer.invoke(IPC.workspace.resume, spaceId),
  closeTab: (terminalId) => ipcRenderer.invoke(IPC.workspace.closeTab, terminalId),
  closeSpace: (spaceId) => ipcRenderer.invoke(IPC.workspace.closeSpace, spaceId),
  write: (terminalId, data) => ipcRenderer.send(IPC.workspace.write, terminalId, data),
  resize: (terminalId, cols, rows) => ipcRenderer.send(IPC.workspace.resize, terminalId, cols, rows),
  onChanged: (listener) => subscribe(IPC.workspace.changed, listener),
  onData: (listener) => subscribe(IPC.workspace.data, listener),
  onReveal: (listener) => subscribe(IPC.workspace.reveal, listener),
};
