import type { IsoDate, ItemId, ItemVisibility } from '@shared/domain';
import type { ItemStateStore } from '../../domain/ports';
import type { Db } from './database';

type Hidden = Exclude<ItemVisibility, { state: 'active' }>;

/** The table's CHECK constraint guarantees each state carries exactly its own columns. */
type ItemStateRow =
  | { item_id: string; state: 'parked'; at: string; reason: string | null; fingerprint: string; until: null }
  | { item_id: string; state: 'snoozed'; at: string; reason: null; fingerprint: null; until: string };

function toVisibility(row: ItemStateRow): Hidden {
  return row.state === 'parked'
    ? { state: 'parked', at: row.at as IsoDate, reason: row.reason, fingerprint: row.fingerprint }
    : { state: 'snoozed', at: row.at as IsoDate, until: row.until as IsoDate };
}

export class SqliteItemStateStore implements ItemStateStore {
  constructor(private readonly db: Db) {}

  get(itemId: ItemId): ItemVisibility {
    const row = this.db.prepare<[string], ItemStateRow>('SELECT * FROM item_state WHERE item_id = ?').get(itemId);
    return row ? toVisibility(row) : { state: 'active' };
  }

  all(): ReadonlyMap<ItemId, ItemVisibility> {
    const rows = this.db.prepare<[], ItemStateRow>('SELECT * FROM item_state').all();
    return new Map(rows.map((row) => [row.item_id as ItemId, toVisibility(row)]));
  }

  set(itemId: ItemId, visibility: Hidden): void {
    const parked = visibility.state === 'parked' ? visibility : null;
    const snoozed = visibility.state === 'snoozed' ? visibility : null;
    this.db
      .prepare(
        `INSERT INTO item_state (item_id, state, at, reason, fingerprint, until) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (item_id) DO UPDATE SET state = excluded.state, at = excluded.at, reason = excluded.reason,
           fingerprint = excluded.fingerprint, until = excluded.until`,
      )
      .run(
        itemId,
        visibility.state,
        visibility.at,
        parked?.reason ?? null,
        parked?.fingerprint ?? null,
        snoozed?.until ?? null,
      );
  }

  clear(itemId: ItemId): void {
    this.db.prepare('DELETE FROM item_state WHERE item_id = ?').run(itemId);
  }
}
