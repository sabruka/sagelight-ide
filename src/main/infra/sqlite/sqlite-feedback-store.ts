import type { FeedbackId, IsoDate, ItemId, PriorityFeedback } from '@shared/domain';
import type { FeedbackStore } from '../../domain/ports';
import { itemSnapshotSchema } from '../../domain/schemas';
import type { Db } from './database';

interface FeedbackRow {
  id: string;
  item_id: string;
  item_snapshot: string;
  direction: 'up' | 'down';
  reason: string;
  created_at: string;
  active: 0 | 1;
}

function toFeedback(row: FeedbackRow): PriorityFeedback | null {
  const snapshot = itemSnapshotSchema.safeParse(JSON.parse(row.item_snapshot));
  if (!snapshot.success) return null;
  return {
    id: row.id as FeedbackId,
    itemId: row.item_id as ItemId,
    itemSnapshot: snapshot.data,
    direction: row.direction,
    reason: row.reason,
    createdAt: row.created_at as IsoDate,
    active: row.active === 1,
  };
}

export class SqliteFeedbackStore implements FeedbackStore {
  constructor(private readonly db: Db) {}

  /** Newest first. */
  list(): readonly PriorityFeedback[] {
    return this.query('SELECT * FROM feedback ORDER BY created_at DESC, rowid DESC');
  }

  listActive(limit: number): readonly PriorityFeedback[] {
    return this.query('SELECT * FROM feedback WHERE active = 1 ORDER BY created_at DESC, rowid DESC LIMIT ?', limit);
  }

  add(feedback: PriorityFeedback): void {
    this.db
      .prepare(
        `INSERT INTO feedback (id, item_id, item_snapshot, direction, reason, created_at, active)
         VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      )
      .run(
        feedback.id,
        feedback.itemId,
        JSON.stringify(feedback.itemSnapshot),
        feedback.direction,
        feedback.reason,
        feedback.createdAt,
        feedback.active ? 1 : 0,
      );
  }

  setActive(id: FeedbackId, active: boolean): void {
    this.db.prepare('UPDATE feedback SET active = ? WHERE id = ?').run(active ? 1 : 0, id);
  }

  remove(id: FeedbackId): void {
    this.db.prepare('DELETE FROM feedback WHERE id = ?').run(id);
  }

  private query(sql: string, ...params: unknown[]): PriorityFeedback[] {
    return this.db
      .prepare<unknown[], FeedbackRow>(sql)
      .all(...params)
      .flatMap((row) => toFeedback(row) ?? []);
  }
}
