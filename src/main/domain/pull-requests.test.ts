import { describe, expect, it, vi } from 'vitest';
import type { PrAnnouncer, PullRequestActions } from './ports';
import {
  announceablePullRequest,
  closablePullRequest,
  markReadyAndAnnounce,
  mergeablePullRequest,
  normalizeChannel,
  prAnnouncement,
  readyablePullRequest,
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

describe('announceablePullRequest', () => {
  it('passes any PR, the owner’s or someone else’s: Request Review posts either', () => {
    expect(announceablePullRequest(ownPr)).toBe(ownPr);
    expect(announceablePullRequest(review)).toBe(review);
  });

  it('refuses anything that is not a pull request', () => {
    expect(() => announceablePullRequest(issue)).toThrow('acme/web#7 is not a pull request');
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

describe('prAnnouncement', () => {
  it('links the PR title to the PR in markdown, which the Slack connector posts as a link', () => {
    expect(prAnnouncement(readyablePullRequest(draft))).toBe(
      '[Fix <b> & "quotes"](https://github.com/acme/web/pull/88)',
    );
  });

  it('escapes brackets and backslashes in the title so it cannot end the link early', () => {
    const tricky = readyablePullRequest({ ...draft, title: 'Fix [x](y) \\ z' });
    expect(prAnnouncement(tricky)).toBe('[Fix \\[x\\](y) \\\\ z](https://github.com/acme/web/pull/88)');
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

describe('markReadyAndAnnounce', () => {
  const setup = (announce: PrAnnouncer['announce'] = async () => {}) => {
    const calls: string[] = [];
    const actions: PullRequestActions = {
      merge: async () => {},
      close: async () => {},
      markReady: vi.fn(async () => void calls.push('ready')),
    };
    const announcer: PrAnnouncer = {
      announce: vi.fn(async (input, signal) => {
        calls.push(`announce ${input.channel}`);
        await announce(input, signal);
      }),
    };
    return { calls, actions, announcer };
  };
  const pr = readyablePullRequest(draft);
  const signal = new AbortController().signal;

  it('marks it ready and posts nothing when no channel is set', async () => {
    const { calls, actions, announcer } = setup();
    await expect(markReadyAndAnnounce({ actions, announcer, channel: '' }, pr, signal)).resolves.toEqual({
      posted: 'none',
    });
    expect(calls).toEqual(['ready']);
  });

  it('marks it ready, then posts the announcement to the channel', async () => {
    const { calls, actions, announcer } = setup();
    await expect(markReadyAndAnnounce({ actions, announcer, channel: 'pr-requests' }, pr, signal)).resolves.toEqual({
      posted: 'yes',
      channel: 'pr-requests',
    });
    expect(calls).toEqual(['ready', 'announce pr-requests']);
    expect(announcer.announce).toHaveBeenCalledWith({ channel: 'pr-requests', text: prAnnouncement(pr) }, signal);
  });

  it('reports a failed post without undoing the mark', async () => {
    const { actions, announcer } = setup(async () => {
      throw new Error('Slack is off');
    });
    await expect(markReadyAndAnnounce({ actions, announcer, channel: 'pr-requests' }, pr, signal)).resolves.toEqual({
      posted: 'failed',
      channel: 'pr-requests',
      message: 'Slack is off',
    });
  });

  it('rejects, and never posts, when GitHub refuses the mark', async () => {
    const { actions, announcer } = setup();
    vi.mocked(actions.markReady).mockRejectedValueOnce(new Error('not a draft'));
    await expect(markReadyAndAnnounce({ actions, announcer, channel: 'pr-requests' }, pr, signal)).rejects.toThrow(
      'not a draft',
    );
    expect(announcer.announce).not.toHaveBeenCalled();
  });
});
