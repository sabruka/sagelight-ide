// The yellow dot: a ticket the owner worked on (held as a started ticket, or started Claude on) that someone else, or
// nobody, holds now. Seeded, auto-refresh off.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const MINE = 'Retry the webhook on a 502';
const LAUNCHED = 'Block roster changes on archived classes';
const HANDED_BACK = 'Trim the export columns';
const NEVER = 'Rename the billing tab';

let scratch: string;
let dbFile: string;
let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-stepped-away-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  dbFile = join(userData, 'sagelight.db');
  const held = (key: string, title: string, metadata: Record<string, string>) =>
    item('jira', key, title, 'PLAT', { key, ...metadata });
  seedIntake(dbFile, [
    held('PLAT-1', MINE, { status: 'In Progress', assignment: 'assigned' }),
    held('PLAT-2', LAUNCHED, { status: 'In QA', assignment: 'assigned', assignedTo: 'Ben Leblanc' }),
    held('PLAT-3', HANDED_BACK, { status: 'In Progress', assignment: 'unassigned' }),
    held('PLAT-4', NEVER, { status: 'In QA', assignment: 'assigned', assignedTo: 'Ben Leblanc' }),
  ]);
  const db = openDb();
  db.prepare('INSERT INTO worked_on (item_id, since) VALUES (?, ?)').run('jira:PLAT-3', '2026-12-01T09:00:00.000Z');
  db.close();
  // The owner once started Claude on PLAT-2, in a Workspace Space that is gone now.
  writeFileSync(
    join(userData, 'launches.json'),
    JSON.stringify([{ itemId: 'jira:PLAT-2', purpose: 'qa', app: 'native', handle: 'gone-space' }]),
  );
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({ settings: { autoRefresh: { free: null, claude: null } } }),
  );
  app = await electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });
  page = await app.firstWindow();
  await page.getByRole('listitem', { name: MINE }).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

function openDb() {
  return new Database(dbFile);
}

const green = (title: string) =>
  page.getByRole('listitem', { name: title }).getByRole('img', { name: "You're working on this" });
const yellow = (title: string) =>
  page.getByRole('listitem', { name: title }).getByRole('img', { name: "You worked on this; it's no longer yours" });

test('a ticket you worked on that someone else, or nobody, holds now lights yellow; one you never touched stays dark', async () => {
  await expect(green(MINE)).toBeVisible();
  await expect(yellow(MINE)).toHaveCount(0);
  await expect(yellow(LAUNCHED)).toBeVisible();
  await expect(green(LAUNCHED)).toHaveCount(0);
  await expect(yellow(HANDED_BACK)).toBeVisible();
  await expect(yellow(NEVER)).toHaveCount(0);
  await expect(green(NEVER)).toHaveCount(0);
});

test('your started ticket is remembered, so it turns yellow once it moves to someone else', async () => {
  await expect
    .poll(() => {
      const db = openDb();
      try {
        return db.prepare('SELECT item_id FROM worked_on ORDER BY item_id').all();
      } finally {
        db.close();
      }
    })
    .toEqual([{ item_id: 'jira:PLAT-1' }, { item_id: 'jira:PLAT-3' }]);
});
