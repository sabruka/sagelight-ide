import Database from 'better-sqlite3';

export type Db = Database.Database;

/** Append only. Index n upgrades a database at `user_version` n to n + 1. */
const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE refresh_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    finished_at TEXT NOT NULL,
    ranked_by TEXT NOT NULL CHECK (ranked_by IN ('claude', 'heuristic')),
    ranking_notice TEXT,
    sources TEXT NOT NULL,
    display_order TEXT
  );
  CREATE TABLE items (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL
  );
  CREATE TABLE rankings (
    run_id INTEGER NOT NULL REFERENCES refresh_runs (id) ON DELETE CASCADE,
    item_id TEXT NOT NULL,
    rank INTEGER NOT NULL,
    score REAL NOT NULL,
    horizon TEXT NOT NULL CHECK (horizon IN ('short', 'long')),
    rationale TEXT NOT NULL,
    PRIMARY KEY (run_id, item_id)
  );
  CREATE TABLE feedback (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL,
    item_snapshot TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('up', 'down')),
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL,
    active INTEGER NOT NULL CHECK (active IN (0, 1))
  );
  CREATE INDEX feedback_by_created_at ON feedback (created_at DESC);
  CREATE TABLE item_state (
    item_id TEXT PRIMARY KEY,
    state TEXT NOT NULL,
    at TEXT NOT NULL,
    reason TEXT,
    fingerprint TEXT,
    until TEXT,
    CHECK (
      (state = 'parked' AND fingerprint IS NOT NULL AND until IS NULL) OR
      (state = 'snoozed' AND until IS NOT NULL AND fingerprint IS NULL AND reason IS NULL)
    )
  );
  `,
  `
  CREATE TABLE added_items (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    added_at TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE review_requests (
    pr_url TEXT PRIMARY KEY,
    requested_at TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE pins (
    item_id TEXT PRIMARY KEY,
    pinned INTEGER NOT NULL,
    at TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE worked_on (
    item_id TEXT PRIMARY KEY,
    since TEXT NOT NULL
  );
  `,
  `
  ALTER TABLE review_requests ADD COLUMN message_url TEXT;
  `,
];

/** Opens (creating if needed) the app database and brings its schema up to date. Safe to call on every start. */
export function openDatabase(path: string): Db {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  const version = db.pragma('user_version', { simple: true }) as number;
  MIGRATIONS.slice(version).forEach((sql, offset) => {
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${version + offset + 1}`);
    })();
  });
  return db;
}
