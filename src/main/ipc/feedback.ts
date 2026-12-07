import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC } from '@shared/ipc';
import type { InboxService } from '../domain/inbox-service';
import { itemIdSchema } from '../domain/schemas';

const bumpSchema = z.object({
  itemId: itemIdSchema,
  direction: z.enum(['up', 'down']),
  reason: z.string().trim().min(1).max(500),
  toEdge: z.boolean(),
});

export interface FeedbackIpcDeps {
  inbox: Pick<InboxService, 'bump'>;
}

export function registerFeedbackIpc({ inbox }: FeedbackIpcDeps): void {
  ipcMain.handle(IPC.feedback.bump, (_event, input: unknown) => inbox.bump(bumpSchema.parse(input)));
}
