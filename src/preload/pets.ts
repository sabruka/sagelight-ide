import { ipcRenderer } from 'electron';
import { IPC, type PetsApi } from '@shared/ipc';

export const pets: PetsApi = {
  list: () => ipcRenderer.invoke(IPC.pets.list),
  frames: (id) => ipcRenderer.invoke(IPC.pets.frames, id),
};
