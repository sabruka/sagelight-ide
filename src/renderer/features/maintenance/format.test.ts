import { describe, expect, it } from 'vitest';
import { clearSummary, confirmClear, formatBytes } from './format';

const WORKTREE = { one: 'worktree', many: 'worktrees' };

describe('formatBytes', () => {
  it.each([
    [0, '0 B'],
    [900, '900 B'],
    [2048, '2.0 KB'],
    [2 * 1024 * 1024, '2.0 MB'],
    [52.4 * 1024 ** 3, '52.4 GB'],
  ])('%d → %s', (bytes, text) => expect(formatBytes(bytes)).toBe(text));
});

describe('clearSummary', () => {
  it('says nothing was old enough', () => {
    expect(clearSummary({ removed: [], skipped: [], freedBytes: 0 }, WORKTREE, 30)).toBe(
      'Nothing was older than 30 days.',
    );
  });

  it('counts what it removed and the space freed, then what git kept and why', () => {
    expect(
      clearSummary(
        { removed: ['/a', '/b'], skipped: [{ path: '/c', reason: 'contains modified files' }], freedBytes: 2048 },
        WORKTREE,
        7,
      ),
    ).toBe('Removed 2 worktrees, freeing 2.0 KB. Kept 1: /c (contains modified files).');
    expect(clearSummary({ removed: ['/a'], skipped: [], freedBytes: 0 }, WORKTREE, 7)).toBe('Removed 1 worktree.');
  });
});

describe('confirmClear', () => {
  it('asks how many it would remove', () => {
    expect(confirmClear(1, WORKTREE, 7)).toBe('Remove 1 worktree unused for 7 days or more?');
    expect(confirmClear(3, { one: 'entry', many: 'entries' }, 1)).toBe('Remove 3 entries unused for 1 day or more?');
  });
});
