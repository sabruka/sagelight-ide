import { ipcRenderer } from 'electron';
import { IPC, type AssistantApi } from '@shared/ipc';

export const assistant: AssistantApi = {
  ask: (input) => ipcRenderer.invoke(IPC.assistant.ask, input),
  stop: () => ipcRenderer.invoke(IPC.assistant.stop),
};
