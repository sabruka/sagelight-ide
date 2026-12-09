// Finds the git worktrees in the owner's repos worth clearing, and clears old ones: the ones Claude made, told apart by
// where they live and what their branch is called, and every linked worktree under ~/git, such as ~/git/web-GG-12.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ClaudeWorktree, ClearResult, IsoDate, WorktreeReport } from '@shared/domain';
import type { LocalRepo } from '../../domain/ports';
import type { Exec } from '../github/exec';
import { diskUsage, mapLimit } from './disk';

export interface WorktreeEntry {
  path: string;
  branch: string | null;
  prunable: boolean;
}

/** The linked worktrees in `git worktree list --porcelain`; the first block is the main checkout. */
export function parseWorktreeList(porcelain: string): WorktreeEntry[] {
  const blocks = porcelain
    .trim()
    .split(/\n\s*\n/)
    .slice(1);
  return blocks.flatMap((block) => {
    const lines = block.split('\n');
    const path = lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length);
    if (!path) return [];
    const ref = lines.find((line) => line.startsWith('branch '))?.slice('branch '.length);
    return [
      {
        path,
        branch: ref ? ref.replace(/^refs\/heads\//, '') : null,
        prunable: lines.some((line) => line.startsWith('prunable')),
      },
    ];
  });
}

const CLAUDE_PATHS = [/\/\.claude\/worktrees\//, /\/\.worktrees\//, /^(\/private)?\/tmp\/claude-/];
const CLAUDE_BRANCHES = [/^worktree-agent-/, /^claude\//];

/**
 * True for a linked worktree under `~/git`, and for one Claude made: under `.claude/worktrees`, `.worktrees`, Claude's
 * temp or `~/.claude`, or on its branch names.
 */
export function isListedWorktree({ path, branch }: Pick<WorktreeEntry, 'path' | 'branch'>, home: string): boolean {
  if (path.startsWith(`${home}/git/`)) return true;
  if (CLAUDE_PATHS.some((pattern) => pattern.test(path)) || path.startsWith(`${home}/.claude/`)) return true;
  return branch !== null && CLAUDE_BRANCHES.some((pattern) => pattern.test(branch));
}

export interface WorktreeFs {
  exists(path: string): boolean;
  /** Epoch ms of the worktree's last checkout, commit or staging. */
  lastUsed(path: string, repo: string): number;
}

const mtime = (path: string): number => {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
};

/** The worktree's admin folder under `<repo>/.git/worktrees`, found from either side. */
function adminDir(path: string, repo: string): string | null {
  try {
    const pointer = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(path, '.git'), 'utf8'))?.[1];
    if (pointer) return pointer.trim();
  } catch {
    // Gone: look it up from the repo's side.
  }
  const root = join(repo, '.git', 'worktrees');
  try {
    for (const id of readdirSync(root)) {
      const gitdir = readFileSync(join(root, id, 'gitdir'), 'utf8').trim();
      if (gitdir === join(path, '.git')) return join(root, id);
    }
  } catch {
    // No worktrees folder.
  }
  return null;
}

export const nodeWorktreeFs: WorktreeFs = {
  exists: existsSync,
  lastUsed(path, repo) {
    const admin = adminDir(path, repo);
    const times = admin ? [admin, join(admin, 'HEAD'), join(admin, 'index')].map(mtime) : [];
    return Math.max(mtime(path), ...times);
  },
};

export interface WorktreeJanitorDeps {
  exec: Exec;
  repos: () => LocalRepo[];
  fs: WorktreeFs;
  home: string;
  now: () => Date;
}

const DAY_MS = 86_400_000;
const GIT_TIMEOUT_MS = 60_000;

export class WorktreeJanitor {
  constructor(private readonly deps: WorktreeJanitorDeps) {}

  async list(): Promise<WorktreeReport> {
    const { exec, repos, fs, home } = this.deps;
    const found = await mapLimit(repos(), 4, async (repo) => {
      try {
        const { stdout } = await exec('git', ['-C', repo.folder, 'worktree', 'list', '--porcelain'], {
          timeoutMs: GIT_TIMEOUT_MS,
        });
        return parseWorktreeList(stdout)
          .filter((entry) => isListedWorktree(entry, home))
          .map((entry) => ({ ...entry, repo: repo.folder }));
      } catch {
        return [];
      }
    });
    // A worktree is also a checkout: a repo folder holding one lists the same worktrees again.
    const unique = found.flat().filter((entry, index, all) => all.findIndex((e) => e.path === entry.path) === index);
    const worktrees: ClaudeWorktree[] = await mapLimit(unique, 4, async ({ repo, path, branch, prunable }) => {
      const gone = prunable || !fs.exists(path);
      return {
        repo,
        path,
        branch,
        lastUsed: new Date(fs.lastUsed(path, repo) || this.deps.now().getTime()).toISOString() as IsoDate,
        sizeBytes: gone ? 0 : await diskUsage(exec, path),
        prunable: gone,
      };
    });
    return { worktrees, totalBytes: worktrees.reduce((sum, tree) => sum + (tree.sizeBytes ?? 0), 0) };
  }

  /** Removes the listed worktrees not used for `days` days. Never forced: git keeps one with changes, and says why. */
  async clear(days: number): Promise<ClearResult> {
    const cutoff = this.deps.now().getTime() - days * DAY_MS;
    const old = (await this.list()).worktrees.filter((tree) => Date.parse(tree.lastUsed) < cutoff);
    const result: ClearResult = { removed: [], skipped: [], freedBytes: 0 };
    const toPrune = new Set<string>();
    for (const tree of old) {
      if (tree.prunable) {
        toPrune.add(tree.repo);
        result.removed.push(tree.path);
        continue;
      }
      try {
        await this.deps.exec('git', ['-C', tree.repo, 'worktree', 'remove', tree.path], { timeoutMs: GIT_TIMEOUT_MS });
        result.removed.push(tree.path);
        result.freedBytes += tree.sizeBytes ?? 0;
      } catch (error) {
        result.skipped.push({ path: tree.path, reason: error instanceof Error ? error.message : String(error) });
      }
    }
    for (const repo of toPrune) {
      await this.deps.exec('git', ['-C', repo, 'worktree', 'prune'], { timeoutMs: GIT_TIMEOUT_MS });
    }
    // Removed before pruned: report in the order the owner saw them listed.
    result.removed.sort((a, b) => old.findIndex((tree) => tree.path === a) - old.findIndex((tree) => tree.path === b));
    return result;
  }
}
