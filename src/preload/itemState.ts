import { ipcRenderer } from 'electron';
import { IPC, type ItemStateApi } from '@shared/ipc';

export const itemState: ItemStateApi = {
  park: (itemId, reason) => ipcRenderer.invoke(IPC.itemState.park, itemId, reason),
  snooze: (itemId, until) => ipcRenderer.invoke(IPC.itemState.snooze, itemId, until),
  restore: (itemId) => ipcRenderer.invoke(IPC.itemState.restore, itemId),
};
