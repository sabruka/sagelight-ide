import { describe, expect, it } from 'vitest';
import type { InboxItem } from '@shared/domain';
import { mergeAvailability, mergeQuestion } from './merge';
import { testItem } from './test-entries';

const pr = (metadata: InboxItem['metadata']): InboxItem =>
  testItem('github-pr', 'acme/web#88', { mergeMethods: 'squash,rebase', baseRef: 'main', ...metadata });

describe('mergeAvailability', () => {
  it('offers the repo’s methods when GitHub would merge: clean, unstable or has_hooks', () => {
    for (const mergeState of ['clean', 'unstable', 'has_hooks']) {
      expect(mergeAvailability(pr({ mergeState }))).toEqual({ methods: ['squash', 'rebase'] });
    }
    expect(mergeAvailability(pr({ mergeState: 'clean', mergeMethods: 'rebase,merge,squash' }))).toEqual({
      methods: ['squash', 'merge', 'rebase'],
    });
  });

  it('says why GitHub would refuse every other state', () => {
    const reasons = Object.fromEntries(
      ['blocked', 'behind', 'dirty', 'draft', 'unknown', 'queued-by-a-future-github'].map((mergeState) => [
        mergeState,
        mergeAvailability(pr({ mergeState })),
      ]),
    );

    expect(reasons).toEqual({
      blocked: { blocked: 'Blocked: needs approval or required checks' },
      behind: { blocked: 'Behind main' },
      dirty: { blocked: 'Has conflicts' },
      draft: { blocked: 'Draft' },
      unknown: { blocked: 'State unknown, refresh' },
      'queued-by-a-future-github': { blocked: 'State unknown, refresh' },
    });
  });

  it('blocks a draft whatever merge state GitHub reports for it', () => {
    expect(mergeAvailability(pr({ draft: true, mergeState: 'clean' }))).toEqual({ blocked: 'Draft' });
    expect(mergeAvailability(pr({ draft: true, mergeState: 'behind' }))).toEqual({ blocked: 'Draft' });
  });

  it('asks for a refresh when the merge facts are missing, as in a snapshot saved before they existed', () => {
    expect(mergeAvailability(testItem('github-pr', 'acme/web#1', { ci: 'passing' }))).toEqual({
      blocked: 'State unknown, refresh',
    });
    expect(mergeAvailability(pr({ mergeState: 'clean', mergeMethods: '' }))).toEqual({
      blocked: 'State unknown, refresh',
    });
  });

  it('never offers a merge for anything but a pull request', () => {
    const issue = testItem('github-issue', 'acme/web#7', { mergeState: 'clean', mergeMethods: 'squash' });

    expect(mergeAvailability(issue)).toEqual({ blocked: 'Not a pull request' });
  });
});

describe('mergeQuestion', () => {
  it('names the method, the PR and the branch it lands on', () => {
    expect(mergeQuestion(pr({}), 'squash')).toBe('Squash and merge acme/web#88 into main?');
    expect(mergeQuestion(pr({ baseRef: 'release/4.2' }), 'merge')).toBe('Merge acme/web#88 into release/4.2?');
    expect(mergeQuestion(pr({}), 'rebase')).toBe('Rebase and merge acme/web#88 into main?');
  });
});
