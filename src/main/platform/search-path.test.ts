import { describe, expect, it } from 'vitest';
import { withToolFolders } from './search-path';

describe('withToolFolders', () => {
  it('adds Homebrew and user bins after the existing entries, once', () => {
    const path = withToolFolders('/usr/bin:/bin:/opt/homebrew/bin', 'darwin', '/Users/me');
    expect(path.split(':')).toEqual([
      '/usr/bin',
      '/bin',
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/Users/me/.local/bin',
      '/Users/me/.claude/local',
    ]);
  });

  it('leaves Windows alone', () => {
    expect(withToolFolders('C:\\Windows', 'win32', 'C:\\Users\\me')).toBe('C:\\Windows');
  });
});
