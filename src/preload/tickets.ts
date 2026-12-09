import { ipcRenderer } from 'electron';
import { IPC, type TicketsApi } from '@shared/ipc';

export const tickets: TicketsApi = {
  closeWontDo: (input) => ipcRenderer.invoke(IPC.tickets.closeWontDo, input),
  moveTicket: (input) => ipcRenderer.invoke(IPC.tickets.moveTicket, input),
  sprintPeople: (input) => ipcRenderer.invoke(IPC.tickets.sprintPeople, input),
};
