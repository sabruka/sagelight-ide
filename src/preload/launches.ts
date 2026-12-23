import { ipcRenderer } from 'electron';
import { IPC, type LaunchesApi } from '@shared/ipc';

export const launches: LaunchesApi = {
  plan: (input) => ipcRenderer.invoke(IPC.launches.plan, input),
  launch: (token) => ipcRenderer.invoke(IPC.launches.launch, token),
  launchElsewhere: (token) => ipcRenderer.invoke(IPC.launches.launchElsewhere, token),
  createProject: (input) => ipcRenderer.invoke(IPC.launches.createProject, input),
  discard: (token) => ipcRenderer.invoke(IPC.launches.discard, token),
  sessions: () => ipcRenderer.invoke(IPC.launches.sessions),
  resume: (input) => ipcRenderer.invoke(IPC.launches.resume, input),
  sendReviewComments: (input) => ipcRenderer.invoke(IPC.launches.sendReviewComments, input),
};
