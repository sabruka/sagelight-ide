import { describe, expect, it } from 'vitest';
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

const bundled = () => '/app/claude';
const loggedIn = () => ({ stdout: 'github.com\n  ✓ Logged in to github.com account someone (keyring)\n' });

describe('checkPrerequisites', () => {
  it('reports the bundled Claude Code and a logged-in gh', async () => {
    const exec = fakeExec({ '/app/claude --version': () => ({ stdout: '2.3.1\n' }), 'gh auth status': loggedIn });

    expect(await checkPrerequisites({ exec, bundledClaude: bundled })).toEqual([
      { id: 'claude', ok: true, detail: 'Claude Code 2.3.1 (bundled)', fixHint: null },
      { id: 'gh', ok: true, detail: 'Logged in to github.com account someone (keyring)', fixHint: null },
    ]);
  });

  it('falls back to claude on PATH when the bundled binary is missing', async () => {
    const exec = fakeExec({ 'claude --version': () => ({ stdout: '2.3.0' }), 'gh auth status': loggedIn });
    const missing = () => {
      throw new Error('no bundled Claude Code binary');
    };

    const [claude] = await checkPrerequisites({ exec, bundledClaude: missing });

    expect(claude).toMatchObject({ ok: true, detail: 'Claude Code 2.3.0 (on PATH)' });
  });

  it('gives a fix hint when Claude Code is nowhere', async () => {
    const [claude] = await checkPrerequisites({ exec: fakeExec({}), bundledClaude: bundled });

    expect(claude).toMatchObject({ ok: false, fixHint: expect.stringContaining('claude.com/claude-code') });
  });

  it('tells the owner to install gh when it is missing', async () => {
    const [, gh] = await checkPrerequisites({ exec: fakeExec({}), bundledClaude: bundled });

    expect(gh).toMatchObject({ ok: false, fixHint: expect.stringContaining('cli.github.com') });
  });

  it('tells the owner to log in when gh is logged out', async () => {
    const exec = fakeExec({ 'gh auth status': () => new ExecError('not logged in', 1, 'You are not logged in') });

    const [, gh] = await checkPrerequisites({ exec, bundledClaude: bundled });

    expect(gh).toEqual({
      id: 'gh',
      ok: false,
      detail: 'gh is not logged in.',
      fixHint: 'Run `gh auth login` in a terminal.',
    });
  });
});
