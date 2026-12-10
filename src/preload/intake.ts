import { ipcRenderer } from 'electron';
import { IPC, type IntakeApi } from '@shared/ipc';
import { subscribe } from './subscribe';

export const intake: IntakeApi = {
  getSnapshot: () => ipcRenderer.invoke(IPC.intake.getSnapshot),
  refresh: () => ipcRenderer.invoke(IPC.intake.refresh),
  refreshSource: (sourceId) => ipcRenderer.invoke(IPC.intake.refreshSource, sourceId),
  refreshItem: (itemId) => ipcRenderer.invoke(IPC.intake.refreshItem, itemId),
  onSnapshot: (listener) => subscribe(IPC.intake.snapshot, listener),
  openExternal: (itemId) => ipcRenderer.invoke(IPC.intake.openExternal, itemId),
  openReviewRequest: (itemId) => ipcRenderer.invoke(IPC.intake.openReviewRequest, itemId),
  removeAdded: (itemId) => ipcRenderer.invoke(IPC.intake.removeAdded, itemId),
  setPinned: (input) => ipcRenderer.invoke(IPC.intake.setPinned, input),
  addReference: (input) => ipcRenderer.invoke(IPC.intake.addReference, input),
};
