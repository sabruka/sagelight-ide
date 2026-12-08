import { ipcRenderer } from 'electron';
import { IPC, type PullRequestsApi } from '@shared/ipc';

export const pullRequests: PullRequestsApi = {
  merge: (input) => ipcRenderer.invoke(IPC.pullRequests.merge, input),
  close: (input) => ipcRenderer.invoke(IPC.pullRequests.close, input),
  markReady: (input) => ipcRenderer.invoke(IPC.pullRequests.markReady, input),
  copyReviewRequest: (input) => ipcRenderer.invoke(IPC.pullRequests.copyReviewRequest, input),
};
