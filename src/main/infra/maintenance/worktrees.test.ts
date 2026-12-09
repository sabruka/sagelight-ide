import { describe, expect, it } from 'vitest';
import type { Exec } from '../github/exec';
import { ExecError } from '../github/exec';
import { isListedWorktree, parseWorktreeList, WorktreeJanitor, type WorktreeFs } from './worktrees';

const HOME = '/Users/me';
const NOW = new Date('2026-12-08T12:00:00Z');
const DAY = 86_400_000;

const porcelain = [
  'worktree /Users/me/git/web',
  'HEAD aaa',
  'branch refs/heads/main',
  '',
  'worktree /Users/me/git/web/.claude/worktrees/agent-1',
  'HEAD bbb',
  'branch refs/heads/worktree-agent-1',
  '',
  'worktree /private/tmp/claude-502/s/1/scratchpad/wt',
  'HEAD ccc',
  'detached',
  'prunable gitdir file points to non-existent location',
  '',
  'worktree /Users/me/src/web-feature',
  'HEAD ddd',
  'branch refs/heads/feature',
  '',
  'worktree /Users/me/git/web-GG-12',
  'HEAD eee',
  'branch refs/heads/bugfix/GG-12_Login',
  '',
].join('\n');

describe('parseWorktreeList', () => {
  it('reads every worktree after the main one, with its branch and whether git can prune it', () => {
    expect(parseWorktreeList(porcelain)).toEqual([
      { path: '/Users/me/git/web/.claude/worktrees/agent-1', branch: 'worktree-agent-1', prunable: false },
      { path: '/private/tmp/claude-502/s/1/scratchpad/wt', branch: null, prunable: true },
      { path: '/Users/me/src/web-feature', branch: 'feature', prunable: false },
      { path: '/Users/me/git/web-GG-12', branch: 'bugfix/GG-12_Login', prunable: false },
    ]);
  });
});

describe('isListedWorktree', () => {
  it.each([
    ['/Users/me/git/web/.claude/worktrees/agent-1', 'x', true],
    ['/Users/me/git/web/.worktrees/GG-674', 'x', true],
    ['/private/tmp/claude-502/s/1/scratchpad/wt', null, true],
    ['/tmp/claude-502/wt', null, true],
    ['/Users/me/.claude/jobs/d81/tmp/pt_1', null, true],
    ['/Users/me/git/web-feature', 'worktree-agent-abc', true],
    ['/Users/me/git/web-feature', 'claude/fix-login', true],
    ['/Users/me/git/web-feature', 'feature', true],
    ['/Users/me/git/app-teacher-next-sc-past-winner', null, true],
    ['/Users/me/git_personal/web-feature', 'feature', false],
    ['/Users/me/src/web-feature', 'feature', false],
    ['/Volumes/work/git/web-feature', 'feature', false],
  ])('%s on %s → %s', (path, branch, expected) => {
    expect(isListedWorktree({ path, branch }, HOME)).toBe(expected);
  });
});

/** A fake git and du; records each call. */
function fakeExec(removable: Set<string>) {
  const calls: string[] = [];
  const exec: Exec = async (file, args) => {
    calls.push(`${file} ${args.join(' ')}`);
    if (file === 'git' && args.includes('list')) return { stdout: porcelain, stderr: '' };
    if (file === 'git' && args.includes('remove')) {
      const path = args.at(-1)!;
      if (!removable.has(path)) throw new ExecError(`fatal: '${path}' contains modified or untracked files`, 128, '');
      return { stdout: '', stderr: '' };
    }
    if (file === 'git' && args.includes('prune')) return { stdout: '', stderr: '' };
    if (file === 'du') return { stdout: `2048\t${args.at(-1)}\n`, stderr: '' };
    throw new Error(`unexpected ${file}`);
  };
  return { exec, calls };
}

const fs = (ages: Record<string, number>): WorktreeFs => ({
  exists: (path) => !path.includes('/private/tmp/'),
  lastUsed: (path) => NOW.getTime() - (ages[path] ?? 0) * DAY,
});

const janitor = (exec: Exec, ages: Record<string, number>) =>
  new WorktreeJanitor({
    exec,
    repos: () => [{ folder: '/Users/me/git/web', name: 'web', origin: 'acme/web' }],
    fs: fs(ages),
    home: HOME,
    now: () => NOW,
  });

describe('WorktreeJanitor', () => {
  it("lists Claude's worktrees and those under ~/git, with when each was last used and its size, and the total", async () => {
    const { exec } = fakeExec(new Set());
    const report = await janitor(exec, { '/Users/me/git/web/.claude/worktrees/agent-1': 3 }).list();

    expect(report.worktrees).toEqual([
      {
        repo: '/Users/me/git/web',
        path: '/Users/me/git/web/.claude/worktrees/agent-1',
        branch: 'worktree-agent-1',
        lastUsed: new Date(NOW.getTime() - 3 * DAY).toISOString(),
        sizeBytes: 2048 * 1024,
        prunable: false,
      },
      {
        repo: '/Users/me/git/web',
        path: '/private/tmp/claude-502/s/1/scratchpad/wt',
        branch: null,
        lastUsed: NOW.toISOString(),
        sizeBytes: 0,
        prunable: true,
      },
      {
        repo: '/Users/me/git/web',
        path: '/Users/me/git/web-GG-12',
        branch: 'bugfix/GG-12_Login',
        lastUsed: NOW.toISOString(),
        sizeBytes: 2048 * 1024,
        prunable: false,
      },
    ]);
    expect(report.totalBytes).toBe(2 * 2048 * 1024);
  });

  it('lists a worktree once when a repo folder holds both the main checkout and one of its worktrees', async () => {
    const { exec } = fakeExec(new Set());
    const both = new WorktreeJanitor({
      exec,
      repos: () => [
        { folder: '/Users/me/git/web', name: 'web', origin: 'acme/web' },
        { folder: '/Users/me/git/web-GG-12', name: 'web-GG-12', origin: 'acme/web' },
      ],
      fs: fs({}),
      home: HOME,
      now: () => NOW,
    });

    expect((await both.list()).worktrees.map((tree) => tree.path)).toEqual([
      '/Users/me/git/web/.claude/worktrees/agent-1',
      '/private/tmp/claude-502/s/1/scratchpad/wt',
      '/Users/me/git/web-GG-12',
    ]);
  });

  it('removes those older than the cutoff with git worktree remove, never forced, and prunes the gone ones', async () => {
    const agent = '/Users/me/git/web/.claude/worktrees/agent-1';
    const { exec, calls } = fakeExec(new Set([agent]));
    const result = await janitor(exec, { [agent]: 10, '/private/tmp/claude-502/s/1/scratchpad/wt': 10 }).clear(7);

    expect(calls.filter((call) => call.includes('remove') || call.includes('prune'))).toEqual([
      `git -C /Users/me/git/web worktree remove ${agent}`,
      'git -C /Users/me/git/web worktree prune',
    ]);
    expect(result).toEqual({
      removed: [agent, '/private/tmp/claude-502/s/1/scratchpad/wt'],
      skipped: [],
      freedBytes: 2048 * 1024,
    });
    expect(calls.some((call) => call.includes('--force'))).toBe(false);
  });

  it('keeps recent ones, and skips one git refuses, saying why', async () => {
    const agent = '/Users/me/git/web/.claude/worktrees/agent-1';
    const { exec } = fakeExec(new Set());
    const result = await janitor(exec, { [agent]: 10 }).clear(7);

    expect(result.removed).toEqual([]);
    expect(result.skipped).toEqual([{ path: agent, reason: `fatal: '${agent}' contains modified or untracked files` }]);
  });
});
