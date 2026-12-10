import { ipcRenderer } from 'electron';
import { IPC, type TicketsApi } from '@shared/ipc';

export const tickets: TicketsApi = {
  closeWontDo: (input) => ipcRenderer.invoke(IPC.tickets.closeWontDo, input),
  moveTicket: (input) => ipcRenderer.invoke(IPC.tickets.moveTicket, input),
  stepTicket: (input) => ipcRenderer.invoke(IPC.tickets.stepTicket, input),
  assignTicket: (input) => ipcRenderer.invoke(IPC.tickets.assignTicket, input),
  sprintPeople: (input) => ipcRenderer.invoke(IPC.tickets.sprintPeople, input),
};
