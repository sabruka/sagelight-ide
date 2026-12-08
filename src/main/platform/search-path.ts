import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

/**
 * Apps opened from Finder get launchd's minimal PATH (/usr/bin:/bin:/usr/sbin:/sbin), so `gh` and `claude` go missing.
 * Append the usual install folders instead of asking a login shell: running the owner's profile can have side
 * effects (an SSO login opening a browser). Pure: returns the new PATH, keeping existing entries first.
 */
export function withToolFolders(path: string | undefined, platform: NodeJS.Platform, home = homedir()): string {
  const current = (path ?? '').split(delimiter).filter(Boolean);
  const extra =
    platform === 'win32'
      ? []
      : [
          '/opt/homebrew/bin',
          '/usr/local/bin',
          join(home, '.local', 'bin'),
          join(home, '.claude', 'local'),
          '/usr/bin',
          '/bin',
        ];
  return [...current, ...extra.filter((dir) => !current.includes(dir))].join(delimiter);
}

export function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** First executable named `name` on PATH, or null. */
export function findOnPath(
  name: string,
  path: string | undefined,
  platform: NodeJS.Platform,
  executable: (file: string) => boolean = isExecutable,
): string | null {
  const names = platform === 'win32' ? [`${name}.exe`, `${name}.cmd`] : [name];
  for (const dir of (path ?? '').split(delimiter)) {
    for (const candidate of names) {
      if (dir && executable(join(dir, candidate))) return join(dir, candidate);
    }
  }
  return null;
}
