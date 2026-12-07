import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitWorktrees } from './worktrees';

let root: string;
let repo: string;
const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' });

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'sagelight-wt-')));
  repo = join(root, 'repo');
  mkdirSync(repo);
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  writeFileSync(join(repo, '.gitignore'), 'build/\n');
  writeFileSync(join(repo, 'README.md'), 'hello\n');
  git('add', '.');
  git('commit', '-qm', 'init');
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const listed = () => git('worktree', 'list', '--porcelain');
const checkedOut: Array<[string, string]> = [];
const fakeCheckout = async (path: string, prUrl: string) => {
  checkedOut.push([path, prUrl]);
};

describe('GitWorktrees', () => {
  it('adds a detached worktree, checks the PR out inside it, and removes it when clean', async () => {
    const worktrees = new GitWorktrees(fakeCheckout);
    const path = join(root, 'worktrees', 't1');

    const worktree = await worktrees.addForPr(repo, path, 'https://github.com/o/r/pull/7');

    expect(worktree).toEqual({ repoDir: repo, path });
    expect(existsSync(join(path, 'README.md'))).toBe(true);
    expect(listed()).toContain(path);
    expect(checkedOut.at(-1)).toEqual([path, 'https://github.com/o/r/pull/7']);

    mkdirSync(join(path, 'build'));
    writeFileSync(join(path, 'build', 'out.js'), 'ignored output');
    expect(await worktrees.removeIfClean(worktree)).toBe(true);
    expect(existsSync(path)).toBe(false);
    expect(listed()).not.toContain(path);
  });

  it('keeps a worktree with uncommitted or untracked changes', async () => {
    const worktrees = new GitWorktrees(fakeCheckout);
    const edited = await worktrees.addForPr(repo, join(root, 'edited'), 'pr');
    writeFileSync(join(edited.path, 'README.md'), 'changed\n');
    const untracked = await worktrees.addForPr(repo, join(root, 'untracked'), 'pr');
    writeFileSync(join(untracked.path, 'new.txt'), 'new\n');

    expect(await worktrees.removeIfClean(edited)).toBe(false);
    expect(await worktrees.removeIfClean(untracked)).toBe(false);
    expect(existsSync(join(edited.path, 'README.md'))).toBe(true);
    expect(existsSync(join(untracked.path, 'new.txt'))).toBe(true);
  });

  it('removes the worktree again when the PR checkout fails', async () => {
    const worktrees = new GitWorktrees(async () => {
      throw new Error('gh: no such PR');
    });
    const path = join(root, 'failed');

    await expect(worktrees.addForPr(repo, path, 'pr')).rejects.toThrow('gh: no such PR');
    expect(existsSync(path)).toBe(false);
    expect(listed()).not.toContain(path);
  });
});
