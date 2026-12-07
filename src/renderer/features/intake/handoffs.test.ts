import { describe, expect, it } from 'vitest';
import type { IntakeItem } from '@shared/domain';
import { availableHandoffs } from './handoffs';
import { testItem } from './test-entries';

type Metadata = IntakeItem['metadata'];

describe('availableHandoffs', () => {
  it('offers only investigate for Jira, Slack and GitHub issues', () => {
    expect(availableHandoffs(testItem('jira', 'PLAT-1'))).toEqual(['investigate']);
    expect(availableHandoffs(testItem('slack', 'C1-2'))).toEqual(['investigate']);
    expect(availableHandoffs(testItem('github-issue', 'api#3', { ci: 'failing' }))).toEqual(['investigate']);
  });

  it('offers review for a PR whose CI is passing, pending or unknown', () => {
    for (const metadata of [{ ci: 'passing' }, { ci: 'pending' }, {}] as Metadata[]) {
      expect(availableHandoffs(testItem('github-pr', 'web#4', metadata))).toEqual(['investigate', 'review']);
    }
  });

  it('offers fix-checks for a PR whose CI is failing', () => {
    expect(availableHandoffs(testItem('github-pr', 'web#5', { ci: 'failing' }))).toEqual([
      'investigate',
      'review',
      'fix-checks',
    ]);
  });

  it('reads the CI state defensively: either key, any common spelling, any case', () => {
    for (const metadata of [{ ci: 'FAILURE' }, { checks: 'failed' }, { ci: 'error' }] as Metadata[]) {
      expect(availableHandoffs(testItem('github-pr', 'web#6', metadata))).toContain('fix-checks');
    }
    const odd: Metadata[] = [{ ci: true }, { ci: 3 }, { ci: null }, { checks: 'unknown' }];
    for (const metadata of odd) {
      expect(availableHandoffs(testItem('github-pr', 'web#7', metadata))).not.toContain('fix-checks');
    }
  });
});
