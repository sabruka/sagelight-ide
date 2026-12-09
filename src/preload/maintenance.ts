import { ipcRenderer } from 'electron';
import { IPC, type MaintenanceApi } from '@shared/ipc';

export const maintenance: MaintenanceApi = {
  worktrees: () => ipcRenderer.invoke(IPC.maintenance.worktrees),
  clearWorktrees: (input) => ipcRenderer.invoke(IPC.maintenance.clearWorktrees, input),
  tempFiles: () => ipcRenderer.invoke(IPC.maintenance.tempFiles),
  clearTempFiles: (input) => ipcRenderer.invoke(IPC.maintenance.clearTempFiles, input),
  docker: () => ipcRenderer.invoke(IPC.maintenance.docker),
  pruneDockerImages: () => ipcRenderer.invoke(IPC.maintenance.pruneDockerImages),
  finishedWindows: () => ipcRenderer.invoke(IPC.maintenance.finishedWindows),
  closeWindows: (input) => ipcRenderer.invoke(IPC.maintenance.closeWindows, input),
};
