import { describe, expect, it } from 'vitest';
import type { IntakeItem, MergeMethod } from '@shared/domain';
import { confirmQuestion, markReadyQuestion, mergeAvailability, offersClose, unansweredComments } from './merge';
import { testItem } from './test-entries';

const pr = (metadata: IntakeItem['metadata']): IntakeItem =>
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

  it('blocks a PR only ignored reviewers approved, even when GitHub calls it clean, and names them', () => {
    expect(
      mergeAvailability(pr({ mergeState: 'clean', approvedBy: '', ignoredApprovers: 'wott-pr-approver' })),
    ).toEqual({ blocked: 'Needs an approval from someone other than wott-pr-approver' });
    expect(mergeAvailability(pr({ mergeState: 'clean', approvedBy: '', ignoredApprovers: 'a-bot,b-bot' }))).toEqual({
      blocked: 'Needs an approval from someone other than a-bot, b-bot',
    });
  });

  it('offers the merge on a PR with comments still waiting on its author: the row says so, Merge stays open', () => {
    expect(
      mergeAvailability(pr({ mergeState: 'clean', approvedBy: 'jo-lee', unanswered: 1, unansweredFrom: 'wongbsn' })),
    ).toEqual({ methods: ['squash', 'rebase'] });
  });

  it('describes unanswered comments, naming who left them', () => {
    expect(unansweredComments({ unanswered: 1, unansweredFrom: 'wongbsn' })).toBe('1 unanswered comment from wongbsn');
    expect(unansweredComments({ unanswered: 3, unansweredFrom: 'wongbsn,emmafattori14' })).toBe(
      '3 unanswered comments from wongbsn, emmafattori14',
    );
    expect(unansweredComments({ unanswered: 0, unansweredFrom: '' })).toBeNull();
  });

  it('offers the merge once someone else approved too, or when no ignored reviewer approved', () => {
    const merges = { methods: ['squash', 'rebase'] };

    expect(
      mergeAvailability(pr({ mergeState: 'clean', approvedBy: 'jo-lee', ignoredApprovers: 'wott-pr-approver' })),
    ).toEqual(merges);
    expect(mergeAvailability(pr({ mergeState: 'clean', approvedBy: '', ignoredApprovers: '' }))).toEqual(merges);
  });

  it('never offers a merge for anything but a pull request', () => {
    const issue = testItem('github-issue', 'acme/web#7', { mergeState: 'clean', mergeMethods: 'squash' });

    expect(mergeAvailability(issue)).toEqual({ blocked: 'Not a pull request' });
  });
});

describe('confirmQuestion', () => {
  it('for a merge, names the method, the PR and the branch it lands on', () => {
    const merge = (method: MergeMethod) => ({ type: 'merge', method }) as const;

    expect(confirmQuestion(pr({}), merge('squash'))).toBe('Squash and merge acme/web#88 into main?');
    expect(confirmQuestion(pr({ baseRef: 'release/4.2' }), merge('merge'))).toBe('Merge acme/web#88 into release/4.2?');
    expect(confirmQuestion(pr({}), merge('rebase'))).toBe('Rebase and merge acme/web#88 into main?');
  });

  it('for a merge, first says when comments still wait on the author', () => {
    expect(confirmQuestion(pr({ unanswered: 2, unansweredFrom: 'wongbsn' }), { type: 'merge', method: 'squash' })).toBe(
      '2 unanswered comments from wongbsn. Squash and merge acme/web#88 into main?',
    );
  });

  it('for a close, says it will not merge', () => {
    expect(confirmQuestion(pr({}), { type: 'close' })).toBe('Close acme/web#88 without merging?');
  });
});

describe('offersClose', () => {
  it('offers to close only the owner’s own PRs, drafts included', () => {
    expect(offersClose(pr({ role: 'author' }))).toBe(true);
    expect(offersClose(pr({ role: 'author', draft: true }))).toBe(true);
    expect(offersClose(pr({ role: 'review-requested' }))).toBe(false);
    expect(offersClose(testItem('github-issue', 'acme/web#7', { role: 'author' }))).toBe(false);
  });
});

describe('markReadyQuestion', () => {
  const draft = testItem('github-pr', 'acme/web#88', { role: 'author', draft: true });

  it('says it copies a review request message', () => {
    expect(markReadyQuestion(draft)).toBe('Mark acme/web#88 ready for review and copy a review request message?');
  });
});
