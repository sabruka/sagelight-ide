import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC } from '@shared/ipc';
import type { InboxService } from '../domain/inbox-service';
import { feedbackIdSchema, itemIdSchema } from '../domain/schemas';

const bumpSchema = z.object({
  itemId: itemIdSchema,
  direction: z.enum(['up', 'down']),
  reason: z.string().trim().min(1).max(500),
  toEdge: z.boolean(),
});

export interface FeedbackIpcDeps {
  inbox: Pick<InboxService, 'bump' | 'feedback' | 'setFeedbackActive' | 'removeFeedback'>;
}

export function registerFeedbackIpc({ inbox }: FeedbackIpcDeps): void {
  ipcMain.handle(IPC.feedback.bump, (_event, input: unknown) => inbox.bump(bumpSchema.parse(input)));
  ipcMain.handle(IPC.feedback.list, () => inbox.feedback());
  ipcMain.handle(IPC.feedback.setActive, (_event, id: unknown, active: unknown) =>
    inbox.setFeedbackActive(feedbackIdSchema.parse(id), z.boolean().parse(active)),
  );
  ipcMain.handle(IPC.feedback.remove, (_event, id: unknown) => inbox.removeFeedback(feedbackIdSchema.parse(id)));
}
