import { ipcMain } from 'electron';
import { z } from 'zod';
import { SOURCE_IDS, type ItemId } from '@shared/domain';
import { IPC, type AddedReference } from '@shared/ipc';
import type { IntakeService } from '../domain/intake-service';
import { itemIdSchema } from '../domain/schemas';
import { desktop } from '../platform/desktop';

export interface IntakeIpcDeps {
  intake: Pick<IntakeService, 'snapshot' | 'refresh' | 'refreshSource' | 'refreshItem' | 'get' | 'removeAdded'> & {
    /** Saves the owner's pin or unpin and sends the snapshot out again. */
    setPinned(itemId: ItemId, pinned: boolean): void;
    /** The Slack message that last asked for this PR's review, or null. */
    reviewRequestLink(itemId: ItemId): string | null;
    /** "Add a Ticket/PR": reads the PR or ticket through its API, adds it and pins it. */
    addReference(reference: string): Promise<AddedReference>;
  };
}

const setPinnedSchema = z.object({ itemId: itemIdSchema, pinned: z.boolean() });
const addReferenceSchema = z.object({ reference: z.string().trim().min(1).max(2000) });

export function registerIntakeIpc({ intake }: IntakeIpcDeps): void {
  ipcMain.handle(IPC.intake.getSnapshot, () => intake.snapshot());
  ipcMain.handle(IPC.intake.refresh, () => intake.refresh());
  ipcMain.handle(IPC.intake.refreshSource, (_event, raw: unknown) =>
    intake.refreshSource(z.enum(SOURCE_IDS).parse(raw)),
  );
  ipcMain.handle(IPC.intake.refreshItem, (_event, rawItemId: unknown) =>
    intake.refreshItem(itemIdSchema.parse(rawItemId)),
  );
  ipcMain.handle(IPC.intake.openExternal, async (_event, rawItemId: unknown) => {
    const item = intake.get(itemIdSchema.parse(rawItemId));
    if (!item) throw new Error(`No Intake item ${String(rawItemId)}`);
    const { protocol } = new URL(item.url);
    if (protocol !== 'https:' && protocol !== 'http:') throw new Error(`Refusing to open a ${protocol} link`);
    await desktop.openExternal(item.url);
  });
  ipcMain.handle(IPC.intake.openReviewRequest, async (_event, rawItemId: unknown) => {
    const link = intake.reviewRequestLink(itemIdSchema.parse(rawItemId));
    if (link === null) throw new Error(`No review request to open for ${String(rawItemId)}`);
    await desktop.openExternal(link);
  });
  ipcMain.handle(IPC.intake.removeAdded, (_event, rawItemId: unknown) =>
    intake.removeAdded(itemIdSchema.parse(rawItemId)),
  );
  ipcMain.handle(IPC.intake.setPinned, (_event, raw: unknown) => {
    const { itemId, pinned } = setPinnedSchema.parse(raw);
    intake.setPinned(itemId, pinned);
  });
  ipcMain.handle(IPC.intake.addReference, (_event, raw: unknown) =>
    intake.addReference(addReferenceSchema.parse(raw).reference),
  );
}
