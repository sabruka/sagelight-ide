import { ipcRenderer } from 'electron';
import { IPC, type ItemStateApi } from '@shared/ipc';

export const itemState: ItemStateApi = {
  dismiss: (itemId, reason) => ipcRenderer.invoke(IPC.itemState.dismiss, itemId, reason),
  snooze: (itemId, until) => ipcRenderer.invoke(IPC.itemState.snooze, itemId, until),
  restore: (itemId) => ipcRenderer.invoke(IPC.itemState.restore, itemId),
};
