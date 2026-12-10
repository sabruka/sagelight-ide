import { describe, expect, it } from 'vitest';
import type { IntakeEntry, IntakeSnapshot } from '@shared/domain';
import { iso, makeItem } from './testing/items';
import { reviewRequestLink, withReviewRequests } from './review-requests';

const entry = (item: IntakeEntry['item']): IntakeEntry => ({
  item,
  ranking: { rank: 1, score: 1, horizon: 'short', rationale: '' },
  visibility: { state: 'active' },
  feedback: [],
  changedSincePark: false,
  addedAt: null,
});

const snapshot = (...entries: IntakeEntry[]): IntakeSnapshot => ({
  entries,
  sources: {} as IntakeSnapshot['sources'],
  refreshing: false,
  lastRefreshedAt: null,
  rankedBy: null,
  rankingNotice: null,
});

describe('withReviewRequests', () => {
  const asked = makeItem('github-pr', 'acme/web#7', { url: 'https://github.com/Acme/Web/pull/7' });
  const quiet = makeItem('github-pr', 'acme/web#8', { url: 'https://github.com/acme/web/pull/8' });
  const ticket = makeItem('jira', 'PLAT-1', { url: 'https://github.com/acme/web/pull/7' });

  const at = iso('2026-12-07T09:00:00Z');
  const messageUrl = 'https://invented.slack.com/archives/C0INVENTED/p1765098000000100';

  it("puts when the review channel last asked for review, and that message's link, on that PR's row, matching the link in any case", () => {
    const result = withReviewRequests(
      snapshot(entry(asked), entry(quiet), entry(ticket)),
      new Map([['https://github.com/acme/web/pull/7', { at, messageUrl }]]),
    );

    expect(result.entries.map((e) => e.item.metadata.reviewRequestedAt)).toEqual([at, undefined, undefined]);
    expect(result.entries.map((e) => e.item.metadata.reviewRequestUrl)).toEqual([messageUrl, undefined, undefined]);
  });

  it('leaves the message link off when Slack gave none', () => {
    const result = withReviewRequests(
      snapshot(entry(asked)),
      new Map([['https://github.com/acme/web/pull/7', { at, messageUrl: null }]]),
    );

    expect(result.entries[0]?.item.metadata).toMatchObject({ reviewRequestedAt: at });
    expect(result.entries[0]?.item.metadata).not.toHaveProperty('reviewRequestUrl');
  });

  it('returns the snapshot as it is when nothing was asked', () => {
    const plain = snapshot(entry(asked));
    expect(withReviewRequests(plain, new Map())).toBe(plain);
  });
});

describe('reviewRequestLink', () => {
  const pr = makeItem('github-pr', 'acme/web#7', { url: 'https://github.com/Acme/Web/pull/7' });
  const at = iso('2026-12-07T09:00:00Z');
  const messageUrl =
    'https://invented.slack.com/archives/C0INVENTED/p1765098000000100?thread_ts=1765098000.000000&cid=C0INVENTED';
  const asked = (link: string | null) => new Map([['https://github.com/acme/web/pull/7', { at, messageUrl: link }]]);

  it("gives the Slack message that last asked for the PR's review", () => {
    expect(reviewRequestLink(pr, asked(messageUrl))).toBe(messageUrl);
  });

  it('gives null for no request, no message link, a link that is not a Slack message, a ticket, or no item', () => {
    expect(reviewRequestLink(pr, new Map())).toBeNull();
    expect(reviewRequestLink(pr, asked(null))).toBeNull();
    expect(
      reviewRequestLink(pr, asked('https://invented.example.com/archives/C0INVENTED/p1765098000000100')),
    ).toBeNull();
    expect(reviewRequestLink(pr, asked('javascript:alert(1)'))).toBeNull();
    expect(reviewRequestLink(makeItem('jira', 'PLAT-1', { url: pr.url }), asked(messageUrl))).toBeNull();
    expect(reviewRequestLink(null, asked(messageUrl))).toBeNull();
  });
});
