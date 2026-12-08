// Multi-repo project folders, as the owner keeps them under ~/git/multirepo_projects: one folder per project, holding a
// symlink (or a clone) per repo it spans, plus notes. Start finds the folder that links every repo a ticket needs, or
// makes one: the folder and one symlink per repo, nothing else.

import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { LocalRepo, ProjectFolderInfo } from '../../domain/ports';
import { originOf } from './repos';

/** One path segment: no slashes, no spaces. `.` and `..` are refused separately. */
export const PROJECT_NAME = /^[A-Za-z0-9._-]+$/;

export interface ProjectFs {
  /** Names in a folder, dotfiles included; [] when it is missing or not a folder. */
  entries(dir: string): string[];
  /** The real path, following links; null when it is missing or broken. */
  resolve(path: string): string | null;
  /** `owner/repo` from `<path>/.git/config`; null when it is not a repo or has no origin. */
  origin(repoPath: string): string | null;
  mtimeMs(path: string): number;
  /** Makes one folder; throws if it exists. */
  mkdir(path: string): void;
  symlink(target: string, path: string): void;
  /** Removes a folder and what is in it (links, not their targets). */
  remove(path: string): void;
}

export const nodeProjectFs: ProjectFs = {
  entries: (dir) => {
    try {
      return readdirSync(dir).sort();
    } catch {
      return [];
    }
  },
  resolve: (path) => {
    try {
      return realpathSync(path);
    } catch {
      return null;
    }
  },
  origin: (repoPath) => {
    try {
      return originOf(readFileSync(join(repoPath, '.git', 'config'), 'utf8'));
    } catch {
      return null;
    }
  },
  mtimeMs: (path) => lstatSync(path).mtimeMs,
  mkdir: (path) => mkdirSync(path),
  symlink: (target, path) => symlinkSync(target, path),
  remove: (path) => rmSync(path, { recursive: true, force: true }),
};

export interface ProjectFolder {
  folder: string;
  /** Every repo it links, `owner/repo`, sorted. */
  covers: string[];
  /** How many of those the ticket does not need. */
  extra: number;
}

const repoName = (ownerRepo: string): string => ownerRepo.slice(ownerRepo.indexOf('/') + 1).toLowerCase();

/** The repos a project folder links: each entry's origin, or a needed repo whose name the entry has when it has none. */
function linkedRepos(folder: string, needed: readonly string[], fs: ProjectFs): Set<string> {
  const repos = new Set<string>();
  for (const name of fs.entries(folder)) {
    const path = fs.resolve(join(folder, name));
    if (path === null || fs.entries(path).length === 0) continue;
    const origin = fs.origin(path);
    if (origin !== null) repos.add(origin.toLowerCase());
    else {
      const byName = needed.find((repo) => repoName(repo) === name.toLowerCase());
      if (byName) repos.add(byName.toLowerCase());
    }
  }
  return repos;
}

/** Every project folder under `root` that holds something, with the repos it links. Dot folders are skipped. */
export function listProjectFolders(root: string, fs: ProjectFs = nodeProjectFs): ProjectFolderInfo[] {
  return fs
    .entries(root)
    .filter((name) => !name.startsWith('.'))
    .map((name) => ({ name, folder: join(root, name) }))
    .filter(({ folder }) => fs.entries(folder).length > 0)
    .map(({ name, folder }) => ({ folder, name, repos: [...linkedRepos(folder, [], fs)].sort() }));
}

/**
 * The project folders under `root` that link every `needed` repo, best first: the fewest extra repos, then the most
 * recently changed. Dot folders are skipped.
 */
export function findProjectFolders(
  root: string,
  needed: readonly string[],
  fs: ProjectFs = nodeProjectFs,
): ProjectFolder[] {
  const wanted = needed.map((repo) => repo.toLowerCase());
  return fs
    .entries(root)
    .filter((name) => !name.startsWith('.'))
    .map((name) => join(root, name))
    .flatMap((folder) => {
      const covers = [...linkedRepos(folder, needed, fs)].sort();
      if (!wanted.every((repo) => covers.includes(repo))) return [];
      return [{ folder, covers, extra: covers.length - wanted.length, mtime: fs.mtimeMs(folder) }];
    })
    .sort((a, b) => a.extra - b.extra || b.mtime - a.mtime)
    .map(({ mtime: _mtime, ...match }) => match);
}

/**
 * Makes `<root>/<name>` with one symlink per repo, named after its clone's folder, and returns the folder. Makes `root`
 * first when it is missing. When a link fails, the new folder is removed again, so nothing half-made stays.
 */
export function createProjectFolder(
  root: string,
  name: string,
  repos: readonly LocalRepo[],
  fs: ProjectFs = nodeProjectFs,
): string {
  if (!PROJECT_NAME.test(name) || name === '.' || name === '..') {
    throw new Error('Name it with letters, digits, dots, dashes or underscores.');
  }
  const folder = join(root, name);
  if (fs.resolve(folder) !== null || fs.entries(root).includes(name)) throw new Error(`${folder} already exists.`);
  if (fs.resolve(root) === null) fs.mkdir(root);
  fs.mkdir(folder);
  try {
    for (const repo of repos) fs.symlink(repo.folder, join(folder, basename(repo.folder)));
  } catch (error) {
    fs.remove(folder);
    throw error;
  }
  return folder;
}
