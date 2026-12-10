import { ipcRenderer } from 'electron';
import { IPC, type PlanningApi } from '@shared/ipc';

export const planning: PlanningApi = {
  list: () => ipcRenderer.invoke(IPC.planning.list),
  folder: () => ipcRenderer.invoke(IPC.planning.folder),
  open: (id) => ipcRenderer.invoke(IPC.planning.open, id),
  refresh: (id, kind) => ipcRenderer.invoke(IPC.planning.refresh, id, kind),
  discover: (input) => ipcRenderer.invoke(IPC.planning.discover, input),
  searchEpics: (input) => ipcRenderer.invoke(IPC.planning.searchEpics, input),
  createEpic: (input) => ipcRenderer.invoke(IPC.planning.createEpic, input),
  create: (input) => ipcRenderer.invoke(IPC.planning.create, input),
  remove: (id) => ipcRenderer.invoke(IPC.planning.remove, id),
  edit: (input) => ipcRenderer.invoke(IPC.planning.edit, input),
};
