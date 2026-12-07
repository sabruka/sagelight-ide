import type { Prerequisite } from '@shared/domain';
import { ExecError, type Exec } from '../github/exec';

const TIMEOUT_MS = 30_000;

async function claude(exec: Exec, bundledClaude: () => string): Promise<Prerequisite> {
  const candidates: Array<{ file: () => string; where: string }> = [
    { file: bundledClaude, where: 'bundled' },
    { file: () => 'claude', where: 'on PATH' },
  ];
  let lastError = 'not found';
  for (const { file, where } of candidates) {
    try {
      const { stdout } = await exec(file(), ['--version'], { timeoutMs: TIMEOUT_MS });
      return { id: 'claude', ok: true, detail: `Claude Code ${stdout.trim()} (${where})`, fixHint: null };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  return {
    id: 'claude',
    ok: false,
    detail: `Claude Code did not run: ${lastError}`,
    fixHint: 'Install Claude Code from https://claude.com/claude-code, then run `claude` once to log in.',
  };
}

async function gh(exec: Exec): Promise<Prerequisite> {
  try {
    const { stdout, stderr } = await exec('gh', ['auth', 'status'], { timeoutMs: TIMEOUT_MS });
    const loggedIn = `${stdout}\n${stderr}`.split('\n').find((line) => /logged in/i.test(line));
    return { id: 'gh', ok: true, detail: loggedIn?.replace(/^[\s✓-]+/, '') ?? 'gh is logged in', fixHint: null };
  } catch (error) {
    if (error instanceof ExecError && error.code === 'ENOENT') {
      return {
        id: 'gh',
        ok: false,
        detail: 'The GitHub CLI (gh) is not installed.',
        fixHint: 'Install it from https://cli.github.com, then run `gh auth login`.',
      };
    }
    return { id: 'gh', ok: false, detail: 'gh is not logged in.', fixHint: 'Run `gh auth login` in a terminal.' };
  }
}

/** Claude Code (the bundled binary, else `claude` on PATH) and a logged-in `gh`. */
export async function checkPrerequisites(deps: { exec: Exec; bundledClaude: () => string }): Promise<Prerequisite[]> {
  return Promise.all([claude(deps.exec, deps.bundledClaude), gh(deps.exec)]);
}
