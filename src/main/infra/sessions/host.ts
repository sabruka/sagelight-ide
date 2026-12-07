// Facts about this machine and build that the sessions area needs at startup.

import { app } from 'electron';
import { accessSync, constants, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { hookSettings } from './hooks';

/** The hook script: `resources/hooks` in dev, `<resources>/hooks` when packaged (outside the asar). */
export function bundledHookScript(): string {
  const dir = app.isPackaged ? join(process.resourcesPath, 'hooks') : join(app.getAppPath(), 'resources', 'hooks');
  return join(dir, 'record-event.mjs');
}

/** Writes the `--settings` file every Claude session starts with. Rewritten on each start, since the binary path can move. */
export function writeHookSettings(file: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(hookSettings(process.execPath, bundledHookScript()), null, 2)}\n`);
}

export function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The environment every pty starts from: the app's own, minus unset entries. */
export function ptyEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined));
}
