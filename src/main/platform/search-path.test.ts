import { describe, expect, it } from 'vitest';
import { findOnPath, withToolFolders } from './search-path';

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

describe('findOnPath', () => {
  it('returns the first folder on PATH that holds the executable', () => {
    const found = new Set(['/b/claude', '/c/claude']);
    expect(findOnPath('claude', '/a:/b:/c', 'darwin', (file) => found.has(file))).toBe('/b/claude');
  });

  it('returns null when no folder holds it', () => {
    expect(findOnPath('claude', '/a:/b', 'darwin', () => false)).toBeNull();
    expect(findOnPath('claude', undefined, 'darwin', () => true)).toBeNull();
  });
});
