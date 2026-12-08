import type { IsoDate } from '@shared/domain';
import type { ReviewRequestLog } from '../../domain/ports';
import type { Db } from './database';

/** Review requests from the review channel are only ever shown for 48 hours; a week covers a late refresh. */
const KEEP_DAYS = 7;

export class SqliteReviewRequestLog implements ReviewRequestLog {
  constructor(private readonly db: Db) {}

  record(requests: readonly { url: string; at: IsoDate }[]): void {
    const upsert = this.db.prepare(
      `INSERT INTO review_requests (pr_url, requested_at) VALUES (?, ?)
       ON CONFLICT (pr_url) DO UPDATE SET requested_at = max(requested_at, excluded.requested_at)`,
    );
    const latest = requests.reduce((max, { at }) => (at > max ? at : max), '');
    this.db.transaction(() => {
      for (const { url, at } of requests) upsert.run(url, at);
      if (latest !== '') {
        const cutoff = new Date(Date.parse(latest) - KEEP_DAYS * 86_400_000).toISOString();
        this.db.prepare('DELETE FROM review_requests WHERE requested_at < ?').run(cutoff);
      }
    })();
  }

  latest(): ReadonlyMap<string, IsoDate> {
    const rows = this.db
      .prepare<[], { pr_url: string; requested_at: string }>('SELECT pr_url, requested_at FROM review_requests')
      .all();
    return new Map(rows.map((row) => [row.pr_url, row.requested_at as IsoDate]));
  }
}
