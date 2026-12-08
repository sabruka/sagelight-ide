// Finds the owner's local git repos: each folder in `settings.repoFolders`, and the folders one level below it, that
// hold a `.git`. Start offers this list to Claude, which picks the one that fits an item.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { LocalRepo } from '../../domain/ports';

/** Enough for any owner's clones; keeps the prompt bounded. */
const MAX_REPOS = 400;

/** `~` and `~/x` in a setting, as an absolute path. */
export function expandHome(path: string, home = homedir()): string {
  if (path === '~') return home;
  return path.startsWith('~/') ? join(home, path.slice(2)) : path;
}

/** `/Users/me/git/x` as `~/git/x`, for showing a path. */
export function tildify(path: string, home = homedir()): string {
  if (path === home) return '~';
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** `owner/repo` from the `[remote "origin"]` url in a `.git/config`. */
export function originOf(gitConfig: string): string | null {
  const section = /\[remote "origin"\]([^[]*)/.exec(gitConfig)?.[1];
  const url = section ? /^\s*url\s*=\s*(\S+)/m.exec(section)?.[1] : undefined;
  if (!url) return null;
  const match = /[:/]([^/:]+\/[^/]+?)(?:\.git)?\/?$/.exec(url);
  return match?.[1] ?? null;
}

export interface RepoFs {
  isDirectory(path: string): boolean;
  /** Subfolder names; empty when the folder cannot be read. */
  subfolders(path: string): string[];
  /** Null when the file cannot be read. */
  readText(path: string): string | null;
}

export const nodeRepoFs: RepoFs = {
  isDirectory: (path) => {
    try {
      return statSync(path).isDirectory();
    } catch {
      return false;
    }
  },
  subfolders: (path) => {
    try {
      return readdirSync(path, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
        .map((entry) => entry.name)
        .filter((name) => !name.startsWith('.'))
        .sort();
    } catch {
      return [];
    }
  },
  readText: (path) => {
    try {
      return readFileSync(path, 'utf8');
    } catch {
      return null;
    }
  },
};

function asRepo(folder: string, fs: RepoFs): LocalRepo | null {
  const git = join(folder, '.git');
  // A worktree or submodule has a `.git` file; only a `.git` folder has a config to read the remote from.
  const isFolder = fs.isDirectory(git);
  if (!isFolder && fs.readText(git) === null) return null;
  const config = isFolder ? fs.readText(join(git, 'config')) : null;
  return { folder, name: basename(folder), origin: config === null ? null : originOf(config) };
}

/** The repos in `roots` (each root itself, then its subfolders), in order, without repeats. */
export function discoverRepos(roots: readonly string[], fs: RepoFs = nodeRepoFs, home = homedir()): LocalRepo[] {
  const repos = new Map<string, LocalRepo>();
  for (const root of roots.map((path) => expandHome(path, home))) {
    if (!fs.isDirectory(root)) continue;
    for (const folder of [root, ...fs.subfolders(root).map((name) => join(root, name))]) {
      if (repos.size >= MAX_REPOS) return [...repos.values()];
      if (repos.has(folder)) continue;
      const repo = asRepo(folder, fs);
      if (repo) repos.set(folder, repo);
    }
  }
  return [...repos.values()];
}
