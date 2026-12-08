import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC } from '@shared/ipc';
import type { AssistantDesk } from './assistant-desk';

const askSchema = z.object({ prompt: z.string().trim().min(1).max(2000) });

export function registerAssistantIpc({ desk }: { desk: AssistantDesk }): void {
  ipcMain.handle(IPC.assistant.ask, (_event, input: unknown) => desk.ask(askSchema.parse(input).prompt));
  ipcMain.handle(IPC.assistant.stop, () => desk.stop());
}
