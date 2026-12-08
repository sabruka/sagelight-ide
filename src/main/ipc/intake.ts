import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc';
import type { IntakeService } from '../domain/intake-service';
import { itemIdSchema } from '../domain/schemas';
import { desktop } from '../platform/desktop';

export interface IntakeIpcDeps {
  intake: Pick<IntakeService, 'snapshot' | 'refresh' | 'get' | 'removeAdded'>;
}

export function registerIntakeIpc({ intake }: IntakeIpcDeps): void {
  ipcMain.handle(IPC.intake.getSnapshot, () => intake.snapshot());
  ipcMain.handle(IPC.intake.refresh, () => intake.refresh());
  ipcMain.handle(IPC.intake.openExternal, async (_event, rawItemId: unknown) => {
    const item = intake.get(itemIdSchema.parse(rawItemId));
    if (!item) throw new Error(`No Intake item ${String(rawItemId)}`);
    const { protocol } = new URL(item.url);
    if (protocol !== 'https:' && protocol !== 'http:') throw new Error(`Refusing to open a ${protocol} link`);
    await desktop.openExternal(item.url);
  });
  ipcMain.handle(IPC.intake.removeAdded, (_event, rawItemId: unknown) =>
    intake.removeAdded(itemIdSchema.parse(rawItemId)),
  );
}
