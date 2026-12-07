import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

export interface ExecResult {
  stdout: string;
  stderr: string;
}

export interface ExecOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** Runs a program with an argv array (never a shell). Injected so sources and checks can be tested without it. */
export type Exec = (file: string, args: readonly string[], options?: ExecOptions) => Promise<ExecResult>;

export class ExecError extends Error {
  constructor(
    message: string,
    /** `ENOENT` when the program is missing, else the exit code. */
    readonly code: string | number | null,
    readonly stderr: string,
  ) {
    super(message);
    this.name = 'ExecError';
  }
}

// An app started from the Dock or Finder inherits a bare PATH, which misses Homebrew and ~/.local/bin.
const EXTRA_PATHS =
  process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local', 'bin')];
const PATH = [process.env.PATH, ...EXTRA_PATHS].filter(Boolean).join(delimiter);

export const execFileText: Exec = (file, args, options = {}) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      [...args],
      {
        signal: options.signal,
        timeout: options.timeoutMs,
        maxBuffer: 32 * 1024 * 1024,
        windowsHide: true,
        env: { ...process.env, PATH },
      },
      (error, stdout, stderr) => {
        if (!error) return resolve({ stdout, stderr });
        if (error.name === 'AbortError') return reject(error);
        reject(new ExecError(stderr.trim() || error.message, error.code ?? null, stderr));
      },
    );
  });
