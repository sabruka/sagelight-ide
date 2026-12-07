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
