import { ipcRenderer } from 'electron';
import { IPC, type FeedbackApi } from '@shared/ipc';

export const feedback: FeedbackApi = {
  bump: (input) => ipcRenderer.invoke(IPC.feedback.bump, input),
};
