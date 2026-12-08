import { describe, expect, it } from 'vitest';
import type { IntakeEntry, IntakeSnapshot } from '@shared/domain';
import { iso, makeItem } from './testing/items';
import { withReviewRequests } from './review-requests';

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

  it("puts when the review channel last asked for review on that PR's row, matching the link in any case", () => {
    const at = iso('2026-12-07T09:00:00Z');
    const result = withReviewRequests(
      snapshot(entry(asked), entry(quiet), entry(ticket)),
      new Map([['https://github.com/acme/web/pull/7', at]]),
    );

    expect(result.entries.map((e) => e.item.metadata.reviewRequestedAt)).toEqual([at, undefined, undefined]);
  });

  it('returns the snapshot as it is when nothing was asked', () => {
    const plain = snapshot(entry(asked));
    expect(withReviewRequests(plain, new Map())).toBe(plain);
  });
});
