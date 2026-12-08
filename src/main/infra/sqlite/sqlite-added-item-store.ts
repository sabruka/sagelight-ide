import type { IntakeItem, IsoDate, ItemId } from '@shared/domain';
import type { AddedItemStore } from '../../domain/ports';
import type { Db } from './database';

interface AddedRow {
  data: string;
  added_at: string;
}

export class SqliteAddedItemStore implements AddedItemStore {
  constructor(private readonly db: Db) {}

  all(): { item: IntakeItem; addedAt: IsoDate }[] {
    return this.db
      .prepare<[], AddedRow>('SELECT data, added_at FROM added_items ORDER BY added_at, rowid')
      .all()
      .map((row) => ({ item: JSON.parse(row.data) as IntakeItem, addedAt: row.added_at as IsoDate }));
  }

  add(items: readonly IntakeItem[], at: IsoDate): void {
    const insert = this.db.prepare(
      `INSERT INTO added_items (id, data, added_at) VALUES (?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET data = excluded.data`,
    );
    this.db.transaction(() => {
      for (const item of items) insert.run(item.id, JSON.stringify(item), at);
    })();
  }

  remove(itemId: ItemId): void {
    this.db.prepare('DELETE FROM added_items WHERE id = ?').run(itemId);
  }
}
