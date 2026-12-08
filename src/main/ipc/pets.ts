import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC } from '@shared/ipc';
import type { PetLibrary } from '../infra/pets/pet-library';

export interface PetsIpcDeps {
  library: PetLibrary;
  /** The owner's own pets folder, where they add `<VPET>_<ACTION>_<FRAME>.png` files. */
  folder: string;
}

export function registerPetsIpc({ library, folder }: PetsIpcDeps): void {
  ipcMain.handle(IPC.pets.list, () => ({ folder, pets: library.list() }));
  ipcMain.handle(IPC.pets.frames, (_event, id: unknown) => library.frames(z.string().min(1).max(64).parse(id)));
}
