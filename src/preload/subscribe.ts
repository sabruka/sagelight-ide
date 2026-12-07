import { ipcRenderer, type IpcRendererEvent } from 'electron';
import type { Unsubscribe } from '@shared/ipc';

/** Forwards a main -> renderer event to `listener`, without exposing the IpcRendererEvent. */
export function subscribe<T>(channel: string, listener: (payload: T) => void): Unsubscribe {
  const handler = (_event: IpcRendererEvent, payload: T) => listener(payload);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}
