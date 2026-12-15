import type { Prerequisite } from '@shared/domain';
import type { LocalRepo } from '../../domain/ports';
import { ExecError, type Exec } from '../github/exec';

const TIMEOUT_MS = 30_000;

/** Whether `claude auth status` (JSON by default) says a login is stored; null when its output is not that JSON. */
function loggedIn(stdout: string): boolean | null {
  try {
    const status: unknown = JSON.parse(stdout);
    if (typeof status === 'object' && status !== null && 'loggedIn' in status) return status.loggedIn === true;
  } catch {
    // Not JSON: an older Claude Code without `auth status`.
  }
  return null;
}

/**
 * The user's own `claude` on PATH, logged in. Start runs that one in every worker app; the binary bundled for the Agent
 * SDK always exists in a packaged app, so it proves nothing about Start.
 */
async function claude(exec: Exec): Promise<Prerequisite> {
  let version: string;
  try {
    version = (await exec('claude', ['--version'], { timeoutMs: TIMEOUT_MS })).stdout.trim();
  } catch (error) {
    const detail =
      error instanceof ExecError && error.code === 'ENOENT' ? 'Claude Code is not installed.' : String(error);
    return {
      id: 'claude',
      ok: false,
      detail,
      fixHint: 'Install Claude Code from https://claude.com/claude-code, then run `claude` once to log in.',
    };
  }
  const name = `Claude Code ${version.replace(/\s*\(Claude Code\)$/, '')}`;
  const notLoggedIn: Prerequisite = {
    id: 'claude',
    ok: false,
    detail: `${name} is not logged in.`,
    fixHint: 'Run `claude` in a terminal and log in.',
  };
  try {
    const { stdout } = await exec('claude', ['auth', 'status'], { timeoutMs: TIMEOUT_MS });
    const status = loggedIn(stdout);
    if (status === false) return notLoggedIn;
    return { id: 'claude', ok: true, detail: status ? `${name}, logged in` : name, fixHint: null };
  } catch {
    // `auth status` exits non-zero when no login is stored.
    return notLoggedIn;
  }
}

async function gh(exec: Exec): Promise<Prerequisite> {
  try {
    const { stdout, stderr } = await exec('gh', ['auth', 'status'], { timeoutMs: TIMEOUT_MS });
    const line = `${stdout}\n${stderr}`.split('\n').find((text) => /logged in/i.test(text));
    return { id: 'gh', ok: true, detail: line?.replace(/^[\s✓-]+/, '') ?? 'gh is logged in', fixHint: null };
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

/** Git repos one level down in the repo folders: what Start offers Claude to pick from. */
function repos(folders: readonly string[], discover: (roots: readonly string[]) => LocalRepo[]): Prerequisite {
  const where = folders.join(', ');
  const count = folders.length === 0 ? 0 : discover(folders).length;
  return count > 0
    ? { id: 'repos', ok: true, detail: `${count} git ${count === 1 ? 'repo' : 'repos'} in ${where}`, fixHint: null }
    : {
        id: 'repos',
        ok: false,
        detail: folders.length === 0 ? 'No repo folders are set.' : `No git repos in ${where}.`,
        fixHint: 'Add the folders your clones live in: Settings → Start → Repo folders.',
      };
}

export interface PrerequisiteDeps {
  exec: Exec;
  repoFolders: () => readonly string[];
  discoverRepos: (roots: readonly string[]) => LocalRepo[];
}

/** Claude Code logged in, a logged-in `gh`, and git repos in the repo folders. */
export async function checkPrerequisites(deps: PrerequisiteDeps): Promise<Prerequisite[]> {
  const [claudeCode, github] = await Promise.all([claude(deps.exec), gh(deps.exec)]);
  return [claudeCode, github, repos(deps.repoFolders(), deps.discoverRepos)];
}
