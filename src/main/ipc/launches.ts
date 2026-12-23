import { ipcMain } from 'electron';
import { z } from 'zod';
import { LAUNCH_PURPOSES, TERMINAL_APPS, type LaunchToken } from '@shared/domain';
import { IPC } from '@shared/ipc';
import { itemIdSchema } from '../domain/schemas';
import type { LaunchService } from '../infra/launch/launch-service';

// The renderer is a trust boundary: it names an item and a purpose, or hands back a token. Nothing it sends reaches
// Claude's prompt.
const runSchema = z.object({
  itemId: itemIdSchema,
  purpose: z.enum(LAUNCH_PURPOSES),
  /** Start with: the worker app the owner picked for a new session, over the one in Settings. */
  app: z.enum(TERMINAL_APPS).optional(),
});
/** Without a purpose: whichever session is open on the item, as a PR's Resume asks for its ticket's. */
const resumeSchema = z.object({ itemId: itemIdSchema, purpose: z.enum(LAUNCH_PURPOSES).optional() });
const tokenSchema = z
  .string()
  .min(1)
  .transform((token) => token as LaunchToken);
/** The name is checked again where the folder is made (project-folders.ts); this keeps junk out early. */
const createProjectSchema = z.object({ token: tokenSchema, name: z.string().trim().min(1).max(100) });

export function registerLaunchesIpc({ launches }: { launches: LaunchService }): void {
  ipcMain.handle(IPC.launches.run, (_event, input: unknown) => {
    const { itemId, purpose, app } = runSchema.parse(input);
    return launches.run(itemId, purpose, app);
  });
  ipcMain.handle(IPC.launches.launch, (_event, token: unknown) => launches.launch(tokenSchema.parse(token)));
  ipcMain.handle(IPC.launches.launchElsewhere, (_event, token: unknown) =>
    launches.launchElsewhere(tokenSchema.parse(token)),
  );
  ipcMain.handle(IPC.launches.createProject, (_event, input: unknown) => {
    const { token, name } = createProjectSchema.parse(input);
    return launches.createProject(token, name);
  });
  ipcMain.handle(IPC.launches.discard, (_event, token: unknown) => launches.discard(tokenSchema.parse(token)));
  ipcMain.handle(IPC.launches.sessions, () => launches.sessions());
  ipcMain.handle(IPC.launches.resume, (_event, input: unknown) => {
    const { itemId, purpose } = resumeSchema.parse(input);
    return launches.resume(itemId, purpose);
  });
}
