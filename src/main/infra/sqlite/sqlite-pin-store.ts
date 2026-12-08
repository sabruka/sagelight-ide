import type { IsoDate, ItemId, OwnerPin } from '@shared/domain';
import type { PinStore } from '../../domain/ports';
import type { Db } from './database';

export class SqlitePinStore implements PinStore {
  constructor(private readonly db: Db) {}

  set(itemId: ItemId, pinned: boolean, at: IsoDate): void {
    this.db
      .prepare(
        `INSERT INTO pins (item_id, pinned, at) VALUES (?, ?, ?)
         ON CONFLICT (item_id) DO UPDATE SET pinned = excluded.pinned, at = excluded.at`,
      )
      .run(itemId, pinned ? 1 : 0, at);
  }

  all(): ReadonlyMap<ItemId, OwnerPin> {
    const rows = this.db
      .prepare<[], { item_id: string; pinned: number; at: string }>('SELECT item_id, pinned, at FROM pins')
      .all();
    return new Map(rows.map((row) => [row.item_id as ItemId, { pinned: row.pinned === 1, at: row.at as IsoDate }]));
  }
}
