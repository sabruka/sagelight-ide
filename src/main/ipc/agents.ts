import { ipcMain, shell } from 'electron';
import { IPC } from '@shared/ipc';
import type { AgentCatalog, AgentFileStore } from '../domain/ports';
import { broadcast } from './broadcast';

export interface AgentsIpcDeps {
  catalog: AgentCatalog;
  store: AgentFileStore;
}

/** Returns a function that stops the `changed` broadcast. */
export function registerAgentsIpc({ catalog, store }: AgentsIpcDeps): () => void {
  ipcMain.handle(IPC.agents.list, () => catalog.list());
  ipcMain.handle(IPC.agents.save, (_event, input: unknown) => {
    const { fileName, content } = (input ?? {}) as Record<string, unknown>;
    if (typeof fileName !== 'string' || typeof content !== 'string')
      throw new Error('save needs a fileName and content');
    return store.save(fileName, content);
  });
  ipcMain.handle(IPC.agents.remove, (_event, fileName: unknown) => {
    if (typeof fileName !== 'string') throw new Error('remove needs a fileName');
    store.remove(fileName);
  });
  ipcMain.handle(IPC.agents.revealFolder, async () => {
    const error = await shell.openPath(store.dir);
    if (error) throw new Error(error);
  });
  return catalog.onChanged((agents) => broadcast(IPC.agents.changed, agents));
}
