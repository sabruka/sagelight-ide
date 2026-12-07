import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface Worktree {
  /** The owner's clone the worktree belongs to. */
  repoDir: string;
  path: string;
}

/** Git worktrees for hand-offs that need the PR's code without touching the owner's checkout. */
export interface Worktrees {
  /** A detached worktree of `repoDir` at `path`, with the PR checked out in it. */
  addForPr(repoDir: string, path: string, prUrl: string): Promise<Worktree>;
  /** Removes the worktree unless it has uncommitted or untracked changes. True when removed. */
  removeIfClean(worktree: Worktree): Promise<boolean>;
}

export class GitWorktrees implements Worktrees {
  constructor(private readonly checkoutPr = checkoutWithGh) {}

  async addForPr(repoDir: string, path: string, prUrl: string): Promise<Worktree> {
    await run('git', ['-C', repoDir, 'worktree', 'add', '--detach', path]);
    const worktree = { repoDir, path };
    try {
      await this.checkoutPr(path, prUrl);
    } catch (error) {
      await run('git', ['-C', repoDir, 'worktree', 'remove', '--force', path]);
      throw error;
    }
    return worktree;
  }

  async removeIfClean({ repoDir, path }: Worktree): Promise<boolean> {
    const { stdout } = await run('git', ['-C', path, 'status', '--porcelain']);
    if (stdout.trim() !== '') return false;
    await run('git', ['-C', repoDir, 'worktree', 'remove', path]);
    return true;
  }
}

/** `--detach` leaves no local branch behind, so two hand-offs on one PR never collide. */
async function checkoutWithGh(worktreePath: string, prUrl: string): Promise<void> {
  await run('gh', ['pr', 'checkout', prUrl, '--detach'], { cwd: worktreePath });
}
