import type { IntakeSnapshot, IsoDate } from '@shared/domain';

/**
 * Each PR row gets `reviewRequestedAt`: when the review channel last asked for its review, from the Slack scout's
 * latest run. Joined as the snapshot goes out, so it never changes a PR's fingerprint (a parked PR stays parked).
 */
export function withReviewRequests(snapshot: IntakeSnapshot, latest: ReadonlyMap<string, IsoDate>): IntakeSnapshot {
  if (latest.size === 0) return snapshot;
  const byUrl = new Map([...latest].map(([url, at]) => [url.toLowerCase(), at]));
  return {
    ...snapshot,
    entries: snapshot.entries.map((entry) => {
      const at = entry.item.kind === 'github-pr' ? byUrl.get(entry.item.url.toLowerCase()) : undefined;
      return at === undefined
        ? entry
        : { ...entry, item: { ...entry.item, metadata: { ...entry.item.metadata, reviewRequestedAt: at } } };
    }),
  };
}
