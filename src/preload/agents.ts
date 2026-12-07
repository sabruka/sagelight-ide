import { ipcRenderer } from 'electron';
import { IPC, type AgentsApi } from '@shared/ipc';
import { subscribe } from './subscribe';

export const agents: AgentsApi = {
  list: () => ipcRenderer.invoke(IPC.agents.list),
  save: (input) => ipcRenderer.invoke(IPC.agents.save, input),
  remove: (fileName) => ipcRenderer.invoke(IPC.agents.remove, fileName),
  revealFolder: () => ipcRenderer.invoke(IPC.agents.revealFolder),
  onChanged: (listener) => subscribe(IPC.agents.changed, listener),
};
