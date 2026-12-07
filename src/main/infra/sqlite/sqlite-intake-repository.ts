import { z } from 'zod';
import type { IntakeItem, IsoDate, ItemId, Ranking } from '@shared/domain';
import type { IntakeRepository, StoredRefresh } from '../../domain/ports';
import { intakeItemSchema, itemIdSchema, sourcesSchema } from '../../domain/schemas';
import type { Db } from './database';

interface RunRow {
  id: number;
  finished_at: string;
  ranked_by: 'claude' | 'heuristic';
  ranking_notice: string | null;
  sources: string;
  display_order: string | null;
}

interface RankedRow {
  item_id: string;
  rank: number;
  score: number;
  horizon: 'short' | 'long';
  rationale: string;
  data: string;
}

const displayOrderSchema = z.array(itemIdSchema);

function parseJson<T>(schema: z.ZodType<T>, text: string): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export class SqliteIntakeRepository implements IntakeRepository {
  /** Refresh runs kept for history; older runs and the items only they reference are pruned. */
  constructor(
    private readonly db: Db,
    private readonly keepRuns = 100,
  ) {}

  saveRefresh(refresh: StoredRefresh): void {
    const insertRun = this.db.prepare(
      'INSERT INTO refresh_runs (finished_at, ranked_by, ranking_notice, sources) VALUES (?, ?, ?, ?)',
    );
    const upsertItem = this.db.prepare(
      'INSERT INTO items (id, data) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data',
    );
    const insertRanking = this.db.prepare(
      'INSERT INTO rankings (run_id, item_id, rank, score, horizon, rationale) VALUES (?, ?, ?, ?, ?, ?)',
    );
    this.db.transaction(() => {
      const runId = insertRun.run(
        refresh.finishedAt,
        refresh.rankedBy,
        refresh.rankingNotice,
        JSON.stringify(refresh.sources),
      ).lastInsertRowid;
      for (const item of refresh.items) upsertItem.run(item.id, JSON.stringify(item));
      for (const [itemId, r] of refresh.rankings) {
        insertRanking.run(runId, itemId, r.rank, r.score, r.horizon, r.rationale);
      }
      this.db
        .prepare('DELETE FROM refresh_runs WHERE id NOT IN (SELECT id FROM refresh_runs ORDER BY id DESC LIMIT ?)')
        .run(this.keepRuns);
      this.db.prepare('DELETE FROM items WHERE id NOT IN (SELECT item_id FROM rankings)').run();
    })();
  }

  loadLatestRefresh(): StoredRefresh | null {
    const run = this.latestRun();
    if (!run) return null;
    const rows = this.db
      .prepare<[number], RankedRow>(
        `SELECT r.item_id, r.rank, r.score, r.horizon, r.rationale, i.data
         FROM rankings r JOIN items i ON i.id = r.item_id
         WHERE r.run_id = ? ORDER BY r.rank`,
      )
      .all(run.id);
    const items: IntakeItem[] = [];
    const rankings = new Map<ItemId, Ranking>();
    for (const row of rows) {
      const item = parseJson(intakeItemSchema, row.data);
      if (!item) continue;
      items.push(item);
      rankings.set(item.id, { rank: row.rank, score: row.score, horizon: row.horizon, rationale: row.rationale });
    }
    return {
      finishedAt: run.finished_at as IsoDate,
      rankedBy: run.ranked_by,
      rankingNotice: run.ranking_notice,
      items,
      rankings,
      sources: parseJson(sourcesSchema, run.sources) ?? {
        jira: { state: 'idle' },
        slack: { state: 'idle' },
        github: { state: 'idle' },
        alerts: { state: 'idle' },
      },
    };
  }

  saveDisplayOrder(order: readonly ItemId[]): void {
    this.db
      .prepare('UPDATE refresh_runs SET display_order = ? WHERE id = (SELECT MAX(id) FROM refresh_runs)')
      .run(JSON.stringify(order));
  }

  loadDisplayOrder(): readonly ItemId[] | null {
    const order = this.latestRun()?.display_order;
    return order ? parseJson(displayOrderSchema, order) : null;
  }

  private latestRun(): RunRow | undefined {
    return this.db.prepare<[], RunRow>('SELECT * FROM refresh_runs ORDER BY id DESC LIMIT 1').get();
  }
}
