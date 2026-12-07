import { describe, expect, it } from 'vitest';
import { closablePullRequest, mergeablePullRequest } from './pull-requests';
import { makeItem } from './testing/items';

const ownPr = makeItem('github-pr', 'acme/web#88', {
  workspaceKey: 'acme/web',
  metadata: { role: 'author', mergeMethods: 'squash,rebase' },
});
const review = makeItem('github-pr', 'acme/api#5', { metadata: { role: 'review-requested', mergeMethods: 'squash' } });
const issue = makeItem('github-issue', 'acme/web#7', { metadata: { role: 'author', mergeMethods: 'squash' } });

describe('mergeablePullRequest', () => {
  it('passes a PR with a method its repo allows', () => {
    expect(mergeablePullRequest(ownPr, 'squash')).toBe(ownPr);
    expect(mergeablePullRequest(review, 'squash')).toBe(review);
  });

  it('refuses a method the repo does not allow, or a PR with no known methods', () => {
    expect(() => mergeablePullRequest(ownPr, 'merge')).toThrow('acme/web does not allow --merge.');
    expect(() => mergeablePullRequest({ ...ownPr, metadata: {} }, 'squash')).toThrow('does not allow --squash');
  });

  it('refuses anything that is not a pull request', () => {
    expect(() => mergeablePullRequest(issue, 'squash')).toThrow('acme/web#7 is not a pull request');
  });
});

describe('closablePullRequest', () => {
  it('passes the owner’s own PR', () => {
    expect(closablePullRequest(ownPr)).toBe(ownPr);
  });

  it('refuses someone else’s PR and anything that is not a PR', () => {
    expect(() => closablePullRequest(review)).toThrow('acme/api#5 is not your PR');
    expect(() => closablePullRequest(issue)).toThrow('acme/web#7 is not a pull request');
  });
});
