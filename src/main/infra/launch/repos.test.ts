import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { discoverRepos, expandHome, originOf, tildify } from './repos';

let home: string;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'sagelight-repos-')));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function repo(path: string, origin?: string): void {
  mkdirSync(join(path, '.git'), { recursive: true });
  const remote = origin ? `[remote "origin"]\n\turl = ${origin}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n` : '';
  writeFileSync(join(path, '.git', 'config'), `[core]\n\tbare = false\n${remote}[branch "main"]\n\tremote = origin\n`);
}

describe('discoverRepos', () => {
  it('finds the repos one level down in each folder, with their origin, in order and without repeats', () => {
    repo(join(home, 'git', 'web'), 'git@github.com:acme/web.git');
    repo(join(home, 'git', 'api'), 'https://github.com/acme/api');
    repo(join(home, 'src', 'scratch'));
    mkdirSync(join(home, 'git', 'notes'));
    mkdirSync(join(home, 'git', '.cache', '.git'), { recursive: true });

    expect(discoverRepos(['~/git', '~/src', '~/git', '~/missing'], undefined, home)).toEqual([
      { folder: join(home, 'git', 'api'), name: 'api', origin: 'acme/api' },
      { folder: join(home, 'git', 'web'), name: 'web', origin: 'acme/web' },
      { folder: join(home, 'src', 'scratch'), name: 'scratch', origin: null },
    ]);
  });

  it('counts a folder that is itself a repo, and a worktree with a .git file', () => {
    repo(join(home, 'solo'), 'git@github.com:me/solo.git');
    mkdirSync(join(home, 'trees', 'web-fix'), { recursive: true });
    writeFileSync(join(home, 'trees', 'web-fix', '.git'), 'gitdir: /elsewhere/.git/worktrees/web-fix\n');

    expect(discoverRepos([join(home, 'solo'), join(home, 'trees')], undefined, home)).toEqual([
      { folder: join(home, 'solo'), name: 'solo', origin: 'me/solo' },
      { folder: join(home, 'trees', 'web-fix'), name: 'web-fix', origin: null },
    ]);
  });
});

describe('originOf', () => {
  it.each([
    ['git@github.com:acme/web.git', 'acme/web'],
    ['https://github.com/acme/web', 'acme/web'],
    ['https://github.com/acme/web.git/', 'acme/web'],
    ['ssh://git@gitlab.example.com/group/tool.git', 'group/tool'],
  ])('reads %s as %s', (url, expected) => {
    expect(originOf(`[remote "origin"]\n\turl = ${url}\n`)).toBe(expected);
  });

  it('ignores remotes other than origin', () => {
    expect(originOf('[remote "upstream"]\n\turl = git@github.com:acme/web.git\n')).toBeNull();
  });
});

describe('home paths', () => {
  it('expands ~ and writes it back', () => {
    expect(expandHome('~', '/Users/me')).toBe('/Users/me');
    expect(expandHome('~/git', '/Users/me')).toBe('/Users/me/git');
    expect(expandHome('/srv/git', '/Users/me')).toBe('/srv/git');
    expect(tildify('/Users/me/git/web', '/Users/me')).toBe('~/git/web');
    expect(tildify('/Users/meg/git', '/Users/me')).toBe('/Users/meg/git');
  });
});
