import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC } from '@shared/ipc';
import type { IntakeService } from '../domain/intake-service';
import { instantSchema, itemIdSchema } from '../domain/schemas';

const reasonSchema = z
  .string()
  .trim()
  .max(500)
  .nullable()
  .transform((reason) => reason || null);

export interface ItemStateIpcDeps {
  intake: Pick<IntakeService, 'park' | 'snooze' | 'restore'>;
}

export function registerItemStateIpc({ intake }: ItemStateIpcDeps): void {
  ipcMain.handle(IPC.itemState.park, (_event, itemId: unknown, reason: unknown) =>
    intake.park(itemIdSchema.parse(itemId), reasonSchema.parse(reason)),
  );
  ipcMain.handle(IPC.itemState.snooze, (_event, itemId: unknown, until: unknown) =>
    intake.snooze(itemIdSchema.parse(itemId), instantSchema.parse(until)),
  );
  ipcMain.handle(IPC.itemState.restore, (_event, itemId: unknown) => intake.restore(itemIdSchema.parse(itemId)));
}
