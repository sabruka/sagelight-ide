import type { IsoDate, ItemId } from '@shared/domain';
import type { WorkedOnStore } from '../../domain/ports';
import type { Db } from './database';

export class SqliteWorkedOnStore implements WorkedOnStore {
  constructor(private readonly db: Db) {}

  add(itemIds: readonly ItemId[], at: IsoDate): void {
    if (itemIds.length === 0) return;
    const insert = this.db.prepare('INSERT OR IGNORE INTO worked_on (item_id, since) VALUES (?, ?)');
    this.db.transaction(() => {
      for (const id of itemIds) insert.run(id, at);
    })();
  }

  all(): ReadonlySet<ItemId> {
    const rows = this.db.prepare<[], { item_id: string }>('SELECT item_id FROM worked_on').all();
    return new Set(rows.map((row) => row.item_id as ItemId));
  }
}
