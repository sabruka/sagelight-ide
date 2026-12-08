import { existsSync } from 'node:fs';
import { spawn } from 'node-pty';
import type { Pty, PtySpawn } from './workspace';

/** A real terminal for the Workspace. */
export const nodePtySpawn: PtySpawn = ({ argv, cwd, env, cols, rows }): Pty => {
  const [file, ...args] = argv;
  if (!file) throw new Error('Nothing to run.');
  // node-pty reports a missing folder only as a failed spawn; say what is wrong.
  if (!existsSync(cwd)) throw new Error(`${cwd} is not there any more.`);
  const pty = spawn(file, args, { name: 'xterm-256color', cwd, env, cols, rows });
  return {
    onData: (listener) => void pty.onData(listener),
    onExit: (listener) => void pty.onExit(({ exitCode }) => listener(exitCode)),
    write: (data) => pty.write(data),
    resize: (c, r) => pty.resize(c, r),
    kill: () => pty.kill(),
  };
};
