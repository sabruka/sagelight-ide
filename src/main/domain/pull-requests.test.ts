import { describe, expect, it } from 'vitest';
import {
  closablePullRequest,
  mergeablePullRequest,
  normalizeChannel,
  readyablePullRequest,
  reviewRequestMessage,
  reviewablePullRequest,
} from './pull-requests';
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

describe('reviewablePullRequest', () => {
  it('passes any PR, the owner’s or someone else’s: Copy Review Request Message copies either', () => {
    expect(reviewablePullRequest(ownPr)).toBe(ownPr);
    expect(reviewablePullRequest(review)).toBe(review);
  });

  it('refuses anything that is not a pull request', () => {
    expect(() => reviewablePullRequest(issue)).toThrow('acme/web#7 is not a pull request');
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

const draft = makeItem('github-pr', 'acme/web#88', {
  url: 'https://github.com/acme/web/pull/88',
  title: 'Fix <b> & "quotes"',
  metadata: { role: 'author', draft: true },
});

describe('reviewRequestMessage', () => {
  it('links the PR title to the PR as HTML, which Slack pastes as a link, with the title and URL as plain text', () => {
    expect(reviewRequestMessage(readyablePullRequest(draft))).toEqual({
      html: '<a href="https://github.com/acme/web/pull/88">Fix &lt;b&gt; &amp; &quot;quotes&quot;</a>',
      text: 'Fix <b> & "quotes" https://github.com/acme/web/pull/88',
    });
  });
});

describe('readyablePullRequest', () => {
  it('passes the owner’s own draft', () => {
    expect(readyablePullRequest(draft)).toBe(draft);
  });

  it('refuses a PR that is not a draft, someone else’s draft, and a ticket', () => {
    expect(() => readyablePullRequest(ownPr)).toThrow(
      'acme/web#88 is not your draft, so Sagelight will not mark it ready.',
    );
    expect(() => readyablePullRequest({ ...review, metadata: { role: 'review-requested', draft: true } })).toThrow(
      'acme/api#5 is not your draft',
    );
    expect(() => readyablePullRequest(makeItem('jira', 'PLAT-1'))).toThrow('PLAT-1 is not a pull request');
  });
});

describe('normalizeChannel', () => {
  it('trims and drops a leading #', () => {
    expect(normalizeChannel(' #pr-requests ')).toBe('pr-requests');
    expect(normalizeChannel('C0INVENTED9')).toBe('C0INVENTED9');
  });
});
