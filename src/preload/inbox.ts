import { ipcRenderer } from 'electron';
import { IPC, type InboxApi } from '@shared/ipc';
import { subscribe } from './subscribe';

export const inbox: InboxApi = {
  getSnapshot: () => ipcRenderer.invoke(IPC.inbox.getSnapshot),
  refresh: () => ipcRenderer.invoke(IPC.inbox.refresh),
  onSnapshot: (listener) => subscribe(IPC.inbox.snapshot, listener),
  openExternal: (itemId) => ipcRenderer.invoke(IPC.inbox.openExternal, itemId),
};
