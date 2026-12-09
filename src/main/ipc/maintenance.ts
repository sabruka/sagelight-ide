import { ipcMain } from 'electron';
import { z } from 'zod';
import { IPC } from '@shared/ipc';
import type { DockerJanitor } from '../infra/maintenance/docker';
import type { TempJanitor } from '../infra/maintenance/temp-files';
import type { WorktreeJanitor } from '../infra/maintenance/worktrees';
import type { FinishedWindows } from '../infra/maintenance/finished-windows';
import { tildify } from '../infra/launch/repos';
import type { ClearResult } from '@shared/domain';

const clearSchema = z.object({ olderThanDays: z.number().int().min(1).max(3650) });
const closeSchema = z.object({ ids: z.array(z.string().min(1).max(500)).max(200) });

export interface MaintenanceIpcDeps {
  worktrees: WorktreeJanitor;
  temp: TempJanitor;
  docker: DockerJanitor;
  windows: FinishedWindows;
}

/** Paths are only shown: every clear lists afresh in main, so the renderer never names what to delete. */
const shown = (result: ClearResult): ClearResult => ({
  ...result,
  removed: result.removed.map((path) => tildify(path)),
  skipped: result.skipped.map((skip) => ({ ...skip, path: tildify(skip.path) })),
});

export function registerMaintenanceIpc({ worktrees, temp, docker, windows }: MaintenanceIpcDeps): void {
  ipcMain.handle(IPC.maintenance.worktrees, async () => {
    const report = await worktrees.list();
    return {
      ...report,
      worktrees: report.worktrees.map((tree) => ({ ...tree, repo: tildify(tree.repo), path: tildify(tree.path) })),
    };
  });
  ipcMain.handle(IPC.maintenance.clearWorktrees, async (_event, input: unknown) =>
    shown(await worktrees.clear(clearSchema.parse(input).olderThanDays)),
  );
  ipcMain.handle(IPC.maintenance.tempFiles, () => temp.list());
  ipcMain.handle(IPC.maintenance.clearTempFiles, async (_event, input: unknown) =>
    shown(await temp.clear(clearSchema.parse(input).olderThanDays)),
  );
  ipcMain.handle(IPC.maintenance.docker, () => docker.usage());
  ipcMain.handle(IPC.maintenance.pruneDockerImages, async () => ({ reclaimed: await docker.pruneImages() }));
  ipcMain.handle(IPC.maintenance.finishedWindows, () => windows.list());
  ipcMain.handle(IPC.maintenance.closeWindows, (_event, input: unknown) => windows.close(closeSchema.parse(input).ids));
}
