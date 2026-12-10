import type { IntakeItem, IntakeSnapshot } from '@shared/domain';
import type { ReviewRequest } from './ports';

/** A Slack message's permalink; its `p` part is the message ts without the dot. */
export const SLACK_MESSAGE_LINK =
  /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.slack\.com\/archives\/[CG][A-Z0-9]+\/p(\d{16})(?:\?\S*)?$/i;

type Requests = ReadonlyMap<string, Omit<ReviewRequest, 'url'>>;

const byUrl = (latest: Requests) => new Map([...latest].map(([url, request]) => [url.toLowerCase(), request]));

/**
 * Each PR row gets `reviewRequestedAt`: when the review channel last asked for its review, from the Slack scout's
 * latest run, and `reviewRequestUrl`, that message's link, when Slack gave one. Joined as the snapshot goes out, so it
 * never changes a PR's fingerprint (a parked PR stays parked).
 */
export function withReviewRequests(snapshot: IntakeSnapshot, latest: Requests): IntakeSnapshot {
  if (latest.size === 0) return snapshot;
  const requests = byUrl(latest);
  return {
    ...snapshot,
    entries: snapshot.entries.map((entry) => {
      const request = entry.item.kind === 'github-pr' ? requests.get(entry.item.url.toLowerCase()) : undefined;
      if (request === undefined) return entry;
      const metadata = {
        ...entry.item.metadata,
        reviewRequestedAt: request.at,
        ...(request.messageUrl !== null && { reviewRequestUrl: request.messageUrl }),
      };
      return { ...entry, item: { ...entry.item, metadata } };
    }),
  };
}

/** The Slack message that last asked for this PR's review, or null when there is none or it is not a Slack link. */
export function reviewRequestLink(item: IntakeItem | null | undefined, latest: Requests): string | null {
  if (item?.kind !== 'github-pr') return null;
  const link = byUrl(latest).get(item.url.toLowerCase())?.messageUrl ?? null;
  return link !== null && SLACK_MESSAGE_LINK.test(link) ? link : null;
}
