import { describe, expect, it } from 'vitest';
import type { LocalRepo } from '../../domain/ports';
import { ExecError, type Exec } from '../github/exec';
import { checkPrerequisites } from './prerequisites';

type Script = Record<string, () => { stdout: string; stderr?: string } | ExecError>;

const fakeExec =
  (script: Script): Exec =>
  async (file, args) => {
    const step = script[[file, ...args].join(' ')];
    const result = step?.() ?? new ExecError(`spawn ${file} ENOENT`, 'ENOENT', '');
    if (result instanceof ExecError) throw result;
    return { stdout: result.stdout, stderr: result.stderr ?? '' };
  };

const ghLoggedIn = () => ({ stdout: 'github.com\n  ✓ Logged in to github.com account someone (keyring)\n' });
const version = () => ({ stdout: '2.1.347 (Claude Code)\n' });
const authStatus = (loggedIn: boolean) => () => ({ stdout: JSON.stringify({ loggedIn, authMethod: 'claude.ai' }) });
const repo = (name: string): LocalRepo => ({ folder: `/home/me/git/${name}`, name, origin: null });

const check = (script: Script, folders: readonly string[] = ['~/git'], found: LocalRepo[] = [repo('web')]) =>
  checkPrerequisites({ exec: fakeExec(script), repoFolders: () => folders, discoverRepos: () => found });

describe('checkPrerequisites', () => {
  it('reports Claude Code logged in, a logged-in gh and the repos found', async () => {
    const script = {
      'claude --version': version,
      'claude auth status': authStatus(true),
      'gh auth status': ghLoggedIn,
    };

    expect(await check(script, ['~/git', '~/src'], [repo('web'), repo('api')])).toEqual([
      { id: 'claude', ok: true, detail: 'Claude Code 2.1.347, logged in', fixHint: null },
      { id: 'gh', ok: true, detail: 'Logged in to github.com account someone (keyring)', fixHint: null },
      { id: 'repos', ok: true, detail: '2 git repos in ~/git, ~/src', fixHint: null },
    ]);
  });

  it('tells the user to log in when Claude Code says no login is stored', async () => {
    const [claude] = await check({ 'claude --version': version, 'claude auth status': authStatus(false) });

    expect(claude).toEqual({
      id: 'claude',
      ok: false,
      detail: 'Claude Code 2.1.347 is not logged in.',
      fixHint: 'Run `claude` in a terminal and log in.',
    });
  });

  it('counts a failing auth status as not logged in', async () => {
    const [claude] = await check({
      'claude --version': version,
      'claude auth status': () => new ExecError('Not logged in', 1, 'Not logged in'),
    });

    expect(claude).toMatchObject({ ok: false, detail: 'Claude Code 2.1.347 is not logged in.' });
  });

  it('passes an older Claude Code whose auth status is not JSON, without claiming a login', async () => {
    const [claude] = await check({ 'claude --version': version, 'claude auth status': () => ({ stdout: 'Usage…' }) });

    expect(claude).toEqual({ id: 'claude', ok: true, detail: 'Claude Code 2.1.347', fixHint: null });
  });

  it('gives an install hint when Claude Code is not on PATH', async () => {
    const [claude] = await check({});

    expect(claude).toMatchObject({
      ok: false,
      detail: 'Claude Code is not installed.',
      fixHint: expect.stringContaining('claude.com/claude-code'),
    });
  });

  it('tells the user to install gh when it is missing', async () => {
    const [, gh] = await check({});

    expect(gh).toMatchObject({ ok: false, fixHint: expect.stringContaining('cli.github.com') });
  });

  it('tells the user to log in when gh is logged out', async () => {
    const [, gh] = await check({ 'gh auth status': () => new ExecError('not logged in', 1, 'You are not logged in') });

    expect(gh).toEqual({
      id: 'gh',
      ok: false,
      detail: 'gh is not logged in.',
      fixHint: 'Run `gh auth login` in a terminal.',
    });
  });

  it('fails the repo check when the repo folders hold no git repos', async () => {
    const [, , repos] = await check({}, ['~/code'], []);

    expect(repos).toEqual({
      id: 'repos',
      ok: false,
      detail: 'No git repos in ~/code.',
      fixHint: 'Add the folders your clones live in: Settings → Start → Repo folders.',
    });
  });

  it('says so when no repo folder is set', async () => {
    const [, , repos] = await check({}, [], [repo('ignored')]);

    expect(repos).toMatchObject({ ok: false, detail: 'No repo folders are set.' });
  });

  it('names one repo in the singular', async () => {
    const [, , repos] = await check({}, ['~/git'], [repo('web')]);

    expect(repos).toMatchObject({ ok: true, detail: '1 git repo in ~/git' });
  });
});
