import { z } from 'zod';
import type { DockerReport } from '@shared/domain';
import { ExecError, type Exec } from '../github/exec';

const rowSchema = z.object({
  Type: z.string(),
  TotalCount: z.coerce.number(),
  Active: z.coerce.number(),
  Size: z.string(),
  Reclaimable: z.string(),
});

const DOCKER_TIMEOUT_MS = 120_000;
/** Pruning every unused image can take a while on a big cache. */
const PRUNE_TIMEOUT_MS = 600_000;

/** Docker's disk use, and removing the images no container uses. */
export class DockerJanitor {
  constructor(private readonly exec: Exec) {}

  async usage(): Promise<DockerReport> {
    try {
      const { stdout } = await this.exec('docker', ['system', 'df', '--format', '{{json .}}'], {
        timeoutMs: DOCKER_TIMEOUT_MS,
      });
      const rows = stdout
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => rowSchema.parse(JSON.parse(line)))
        .map((row) => ({
          type: row.Type,
          total: row.TotalCount,
          active: row.Active,
          size: row.Size,
          reclaimable: row.Reclaimable,
        }));
      return { available: true, rows };
    } catch (error) {
      if (error instanceof ExecError && error.code === 'ENOENT')
        return { available: false, reason: 'Docker is not installed.' };
      return { available: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }

  /** `docker image prune --all --force`: every image no container uses, tagged or not. Returns the space Docker freed. */
  async pruneImages(): Promise<string> {
    const { stdout } = await this.exec('docker', ['image', 'prune', '--all', '--force'], {
      timeoutMs: PRUNE_TIMEOUT_MS,
    });
    return /Total reclaimed space:\s*(\S+)/.exec(stdout)?.[1] ?? '0B';
  }
}
