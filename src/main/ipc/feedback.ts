import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC } from '@shared/ipc';
import type { IntakeService } from '../domain/intake-service';
import { itemIdSchema } from '../domain/schemas';

const bumpSchema = z.object({
  itemId: itemIdSchema,
  direction: z.enum(['up', 'down']),
  reason: z.string().trim().min(1).max(500),
  toEdge: z.boolean(),
});

export interface FeedbackIpcDeps {
  intake: Pick<IntakeService, 'bump'>;
}

export function registerFeedbackIpc({ intake }: FeedbackIpcDeps): void {
  ipcMain.handle(IPC.feedback.bump, (_event, input: unknown) => intake.bump(bumpSchema.parse(input)));
}
