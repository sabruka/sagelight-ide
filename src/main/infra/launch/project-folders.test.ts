import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LocalRepo } from '../../domain/ports';
import { createProjectFolder, findProjectFolders, nodeProjectFs, type ProjectFs } from './project-folders';

let home: string;
let root: string;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'sagelight-projects-')));
  root = join(home, 'git', 'multirepo_projects');
  mkdirSync(root, { recursive: true });
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

/** A clone at ~/git/<name> with an origin of acme/<name>, unless told otherwise. */
function clone(name: string, origin: string | null = `acme/${name}`): LocalRepo {
  const folder = join(home, 'git', name);
  mkdirSync(join(folder, '.git'), { recursive: true });
  const remote = origin ? `[remote "origin"]\n\turl = git@github.com:${origin}.git\n` : '';
  writeFileSync(join(folder, '.git', 'config'), `[core]\n\tbare = false\n${remote}`);
  return { folder, name, origin };
}

/** A project folder linking the given clones, changed `ageDays` ago. */
function project(name: string, clones: readonly LocalRepo[], ageDays = 0): void {
  const folder = join(root, name);
  mkdirSync(folder);
  for (const repo of clones) symlinkSync(repo.folder, join(folder, repo.name));
  writeFileSync(join(folder, 'NOTES.md'), 'notes');
  const when = new Date(Date.now() - ageDays * 86_400_000);
  utimesSync(folder, when, when);
}

describe('findProjectFolders', () => {
  beforeEach(() => {
    const [appParent, graphql, dippr, core] = ['app-parent', 'prodigy-graphql', 'dippr', 'prodigy-databricks-core'].map(
      (name) => clone(name),
    );
    project('app-parent', [appParent!, graphql!]);
    project('data', [dippr!, graphql!, core!]);
    mkdirSync(join(root, 'notes-only'));
    writeFileSync(join(root, 'notes-only', 'README.md'), 'nothing linked');
    mkdirSync(join(root, '.github'));
  });

  it('finds the folder that links every needed repo, by origin', () => {
    expect(findProjectFolders(root, ['acme/app-parent', 'acme/prodigy-graphql'])).toEqual([
      { folder: join(root, 'app-parent'), covers: ['acme/app-parent', 'acme/prodigy-graphql'], extra: 0 },
    ]);
  });

  it('counts the repos a match links beyond the needed ones', () => {
    expect(findProjectFolders(root, ['acme/prodigy-graphql', 'acme/dippr'])).toEqual([
      {
        folder: join(root, 'data'),
        covers: ['acme/dippr', 'acme/prodigy-databricks-core', 'acme/prodigy-graphql'],
        extra: 1,
      },
    ]);
  });

  it('puts the fewest extra repos first, then the newest', () => {
    const graphql = {
      folder: join(home, 'git', 'prodigy-graphql'),
      name: 'prodigy-graphql',
      origin: 'acme/prodigy-graphql',
    };
    const dippr = { folder: join(home, 'git', 'dippr'), name: 'dippr', origin: 'acme/dippr' };
    project('old-pair', [graphql, dippr], 30);
    project('new-pair', [graphql, dippr], 1);
    expect(findProjectFolders(root, ['acme/dippr', 'acme/prodigy-graphql']).map((match) => match.folder)).toEqual([
      join(root, 'new-pair'),
      join(root, 'old-pair'),
      join(root, 'data'),
    ]);
  });

  it('matches a linked repo with no origin by its folder name', () => {
    project('local', [clone('scratch', null), { ...clone('dippr'), name: 'dippr' }]);
    expect(findProjectFolders(root, ['me/scratch', 'acme/dippr']).map((match) => match.folder)).toEqual([
      join(root, 'local'),
    ]);
  });

  it('finds nothing when a needed repo is linked nowhere, or the root is missing', () => {
    expect(findProjectFolders(root, ['acme/app-parent', 'acme/unknown'])).toEqual([]);
    expect(findProjectFolders(join(home, 'missing'), ['acme/dippr', 'acme/prodigy-graphql'])).toEqual([]);
  });
});

describe('createProjectFolder', () => {
  it('makes the folder with one link per repo, named after its clone', () => {
    const web = clone('web');
    const api = clone('api');

    const folder = createProjectFolder(root, 'orders', [web, api]);

    expect(folder).toBe(join(root, 'orders'));
    expect(readlinkSync(join(folder, 'web'))).toBe(web.folder);
    expect(readlinkSync(join(folder, 'api'))).toBe(api.folder);
  });

  it('makes the root when it does not exist yet', () => {
    rmSync(root, { recursive: true });
    expect(existsSync(createProjectFolder(root, 'orders', [clone('web')]))).toBe(true);
  });

  it.each(['bad name', '../escape', '.', '..', ''])('refuses the name %j and makes nothing', (name) => {
    expect(() => createProjectFolder(root, name, [clone('web')])).toThrow(
      'Name it with letters, digits, dots, dashes or underscores.',
    );
    expect(nodeProjectFs.entries(root)).toEqual([]);
  });

  it('refuses a name that exists', () => {
    mkdirSync(join(root, 'orders'));
    expect(() => createProjectFolder(root, 'orders', [clone('web')])).toThrow(
      `${join(root, 'orders')} already exists.`,
    );
  });

  it('removes the folder again when a link fails', () => {
    let links = 0;
    const failing: ProjectFs = {
      ...nodeProjectFs,
      symlink: (target, path) => {
        links += 1;
        if (links === 2) throw new Error('EACCES: permission denied');
        nodeProjectFs.symlink(target, path);
      },
    };

    expect(() => createProjectFolder(root, 'orders', [clone('web'), clone('api')], failing)).toThrow('EACCES');
    expect(existsSync(join(root, 'orders'))).toBe(false);
  });
});
