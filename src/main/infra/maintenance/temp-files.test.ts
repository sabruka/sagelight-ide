import { mkdirSync, mkdtempSync, existsSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Exec } from '../github/exec';
import { TempJanitor } from './temp-files';

const NOW = new Date('2026-12-08T12:00:00Z');
const DAY = 86_400_000;
const du: Exec = async (_file, args) => ({ stdout: `4\t${args.at(-1)}\n`, stderr: '' });

/** Claude's temp folder: a project folder with two sessions, the scratchpads' `s`, and a loose file. */
function claudeTemp() {
  const root = mkdtempSync(join(tmpdir(), 'sagelight-claude-tmp-'));
  const age = (path: string, days: number) => {
    const at = new Date(NOW.getTime() - days * DAY);
    utimesSync(path, at, at);
  };
  for (const dir of ['-Users-me-git-web/old-session', '-Users-me-git-web/new-session', 's/123']) {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, 'out.txt'), 'x');
  }
  writeFileSync(join(root, 'loose.log'), 'x');
  age(join(root, '-Users-me-git-web/old-session/out.txt'), 20);
  age(join(root, '-Users-me-git-web/old-session'), 20);
  age(join(root, '-Users-me-git-web/new-session/out.txt'), 1);
  age(join(root, '-Users-me-git-web/new-session'), 1);
  age(join(root, 's/123/out.txt'), 9);
  age(join(root, 's/123'), 9);
  age(join(root, 'loose.log'), 30);
  return root;
}

describe('TempJanitor', () => {
  it('lists each session folder and loose file in Claude’s temp folder, oldest first, with sizes', async () => {
    const root = claudeTemp();
    const report = await new TempJanitor({ exec: du, folder: () => root, now: () => NOW }).list();

    expect(report.folder).toBe(root);
    expect(report.entries.map(({ path, lastUsed }) => [path.slice(root.length + 1), lastUsed])).toEqual([
      ['loose.log', new Date(NOW.getTime() - 30 * DAY).toISOString()],
      ['-Users-me-git-web/old-session', new Date(NOW.getTime() - 20 * DAY).toISOString()],
      ['s/123', new Date(NOW.getTime() - 9 * DAY).toISOString()],
      ['-Users-me-git-web/new-session', new Date(NOW.getTime() - 1 * DAY).toISOString()],
    ]);
    expect(report.totalBytes).toBe(4 * 4096);
  });

  it('deletes only entries unused for longer than the cutoff', async () => {
    const root = claudeTemp();
    const result = await new TempJanitor({ exec: du, folder: () => root, now: () => NOW }).clear(7);

    expect(result.removed.map((path) => path.slice(root.length + 1))).toEqual([
      'loose.log',
      '-Users-me-git-web/old-session',
      's/123',
    ]);
    expect(result.freedBytes).toBe(3 * 4096);
    expect(existsSync(join(root, '-Users-me-git-web/new-session/out.txt'))).toBe(true);
    expect(existsSync(join(root, '-Users-me-git-web/old-session'))).toBe(false);
  });

  it('reports no folder when Claude has no temp folder', async () => {
    const report = await new TempJanitor({ exec: du, folder: () => '/nonexistent/claude-0', now: () => NOW }).list();
    expect(report).toEqual({ folder: null, entries: [], totalBytes: 0 });
  });
});
