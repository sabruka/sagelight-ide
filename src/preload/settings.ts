import { ipcRenderer } from 'electron';
import { IPC, type SettingsApi } from '@shared/ipc';

export const settings: SettingsApi = {
  get: () => ipcRenderer.invoke(IPC.settings.get),
  update: (patch) => ipcRenderer.invoke(IPC.settings.update, patch),
  setApiKey: (key) => ipcRenderer.invoke(IPC.settings.setApiKey, key),
  checkPrerequisites: () => ipcRenderer.invoke(IPC.settings.checkPrerequisites),
  pickFolder: () => ipcRenderer.invoke(IPC.settings.pickFolder),
};
