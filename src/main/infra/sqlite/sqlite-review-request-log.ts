import type { IsoDate } from '@shared/domain';
import type { ReviewRequest, ReviewRequestLog } from '../../domain/ports';
import type { Db } from './database';

/** Review requests from the review channel are only ever shown for 48 hours; a week covers a late refresh. */
const KEEP_DAYS = 7;

export class SqliteReviewRequestLog implements ReviewRequestLog {
  constructor(private readonly db: Db) {}

  record(requests: readonly ReviewRequest[]): void {
    // SET reads the row as it was, so the message link follows whichever ask is the later one.
    const upsert = this.db.prepare(
      `INSERT INTO review_requests (pr_url, requested_at, message_url) VALUES (?, ?, ?)
       ON CONFLICT (pr_url) DO UPDATE SET
         requested_at = max(requested_at, excluded.requested_at),
         message_url = CASE WHEN excluded.requested_at >= requested_at THEN excluded.message_url ELSE message_url END`,
    );
    const latest = requests.reduce((max, { at }) => (at > max ? at : max), '');
    this.db.transaction(() => {
      for (const { url, at, messageUrl } of requests) upsert.run(url, at, messageUrl);
      if (latest !== '') {
        const cutoff = new Date(Date.parse(latest) - KEEP_DAYS * 86_400_000).toISOString();
        this.db.prepare('DELETE FROM review_requests WHERE requested_at < ?').run(cutoff);
      }
    })();
  }

  latest(): ReadonlyMap<string, Omit<ReviewRequest, 'url'>> {
    const rows = this.db
      .prepare<[], { pr_url: string; requested_at: string; message_url: string | null }>(
        'SELECT pr_url, requested_at, message_url FROM review_requests',
      )
      .all();
    return new Map(rows.map((row) => [row.pr_url, { at: row.requested_at as IsoDate, messageUrl: row.message_url }]));
  }
}
