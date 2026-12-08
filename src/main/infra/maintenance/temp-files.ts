// Claude Code's temp folder (/private/tmp/claude-<uid> on macOS): one folder per project, one per session inside it,
// plus the scratchpads under `s`. Sessions that ended long ago leave their output there.

import { readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ClearResult, IsoDate, TempEntry, TempReport } from '@shared/domain';
import type { Exec } from '../github/exec';
import { diskUsage, mapLimit } from './disk';

const DAY_MS = 86_400_000;
/** Enough to date a session folder without walking a node_modules. */
const MAX_FILES = 2_000;

/** The newest mtime in a file or folder, looking at no more than MAX_FILES entries. */
function newest(path: string): number {
  let latest = 0;
  let seen = 0;
  const walk = (current: string) => {
    if (seen++ > MAX_FILES) return;
    let stat;
    try {
      stat = statSync(current, { throwIfNoEntry: false });
    } catch {
      return;
    }
    if (!stat) return;
    latest = Math.max(latest, stat.mtimeMs);
    if (!stat.isDirectory()) return;
    let children: string[];
    try {
      children = readdirSync(current);
    } catch {
      return;
    }
    for (const child of children) walk(join(current, child));
  };
  walk(path);
  return latest;
}

const isDirectory = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const list = (path: string): string[] => {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
};

export interface TempJanitorDeps {
  exec: Exec;
  /** `/private/tmp/claude-<uid>`, or SAGELIGHT_CLAUDE_TMP in end-to-end runs. */
  folder: () => string;
  now: () => Date;
}

export class TempJanitor {
  constructor(private readonly deps: TempJanitorDeps) {}

  /** Each session folder and loose file, oldest first. */
  async list(): Promise<TempReport> {
    const folder = this.deps.folder();
    if (!isDirectory(folder)) return { folder: null, entries: [], totalBytes: 0 };
    const paths = list(folder).flatMap((name) => {
      const path = join(folder, name);
      const children = isDirectory(path) ? list(path) : [];
      return children.length > 0 ? children.map((child) => join(path, child)) : [path];
    });
    const entries: TempEntry[] = await mapLimit(paths, 4, async (path) => ({
      path,
      lastUsed: new Date(newest(path)).toISOString() as IsoDate,
      sizeBytes: await diskUsage(this.deps.exec, path),
    }));
    entries.sort((a, b) => Date.parse(a.lastUsed) - Date.parse(b.lastUsed));
    return { folder, entries, totalBytes: entries.reduce((sum, entry) => sum + (entry.sizeBytes ?? 0), 0) };
  }

  /** Deletes the entries unused for `days` days. A running session writes as it goes, so it is never that old. */
  async clear(days: number): Promise<ClearResult> {
    const cutoff = this.deps.now().getTime() - days * DAY_MS;
    const result: ClearResult = { removed: [], skipped: [], freedBytes: 0 };
    for (const entry of (await this.list()).entries) {
      if (Date.parse(entry.lastUsed) >= cutoff) continue;
      try {
        rmSync(entry.path, { recursive: true, force: true });
        result.removed.push(entry.path);
        result.freedBytes += entry.sizeBytes ?? 0;
      } catch (error) {
        result.skipped.push({ path: entry.path, reason: error instanceof Error ? error.message : String(error) });
      }
    }
    return result;
  }
}
