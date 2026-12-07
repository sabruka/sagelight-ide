import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC } from '@shared/ipc';
import type { InboxService } from '../domain/inbox-service';
import { instantSchema, itemIdSchema } from '../domain/schemas';

const reasonSchema = z
  .string()
  .trim()
  .max(500)
  .nullable()
  .transform((reason) => reason || null);

export interface ItemStateIpcDeps {
  inbox: Pick<InboxService, 'park' | 'snooze' | 'restore'>;
}

export function registerItemStateIpc({ inbox }: ItemStateIpcDeps): void {
  ipcMain.handle(IPC.itemState.park, (_event, itemId: unknown, reason: unknown) =>
    inbox.park(itemIdSchema.parse(itemId), reasonSchema.parse(reason)),
  );
  ipcMain.handle(IPC.itemState.snooze, (_event, itemId: unknown, until: unknown) =>
    inbox.snooze(itemIdSchema.parse(itemId), instantSchema.parse(until)),
  );
  ipcMain.handle(IPC.itemState.restore, (_event, itemId: unknown) => inbox.restore(itemIdSchema.parse(itemId)));
}
