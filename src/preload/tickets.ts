import { ipcRenderer } from 'electron';
import { IPC, type TicketsApi } from '@shared/ipc';

export const tickets: TicketsApi = {
  closeWontDo: (input) => ipcRenderer.invoke(IPC.tickets.closeWontDo, input),
  moveToInReview: (input) => ipcRenderer.invoke(IPC.tickets.moveToInReview, input),
};
