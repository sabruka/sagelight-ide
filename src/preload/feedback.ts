import { ipcRenderer } from 'electron';
import { IPC, type FeedbackApi } from '@shared/ipc';

export const feedback: FeedbackApi = {
  bump: (input) => ipcRenderer.invoke(IPC.feedback.bump, input),
  list: () => ipcRenderer.invoke(IPC.feedback.list),
  setActive: (id, active) => ipcRenderer.invoke(IPC.feedback.setActive, id, active),
  remove: (id) => ipcRenderer.invoke(IPC.feedback.remove, id),
};
