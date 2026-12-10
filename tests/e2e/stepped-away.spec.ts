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
const LET_GO = 'Cache the roster lookup';
const READY = 'Add a CSV header row';
const NOBODYS = 'Log the slow roster query';

let scratch: string;
let dbFile: string;
let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-stepped-away-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  dbFile = join(userData, 'sagelight.db');
  const held = (key: string, title: string, metadata: Record<string, string | boolean>) =>
    item('jira', key, title, 'PLAT', { key, ...metadata });
  // Ranked with the dark ticket first: the green and yellow ones still lead.
  seedIntake(dbFile, [
    held('PLAT-4', NEVER, { status: 'In QA', assignment: 'assigned', assignedTo: 'Ben Leblanc' }),
    held('PLAT-1', MINE, { status: 'In Progress', assignment: 'assigned' }),
    held('PLAT-2', LAUNCHED, { status: 'In QA', assignment: 'assigned', assignedTo: 'Ben Leblanc' }),
    held('PLAT-3', HANDED_BACK, { status: 'In Progress', assignment: 'unassigned' }),
    // The owner unassigned themselves: Jira says nobody holds it, but it was never ready to pick up.
    held('PLAT-5', LET_GO, { status: 'In Progress', assignment: 'assigned', noAssignee: true }),
    // Never worked on: one ready to pick up, and one Jira says nobody holds that was never ready.
    held('PLAT-6', READY, { status: 'To Do', assignment: 'unassigned' }),
    held('PLAT-7', NOBODYS, { status: 'In Progress', assignment: 'assigned', noAssignee: true }),
  ]);
  const db = openDb();
  const workedOn = db.prepare('INSERT INTO worked_on (item_id, since) VALUES (?, ?)');
  workedOn.run('jira:PLAT-3', '2026-12-01T09:00:00.000Z');
  workedOn.run('jira:PLAT-5', '2026-12-02T09:00:00.000Z');
  db.close();
  // The owner ran QA on PLAT-2 in a Workspace Space that is still open: an open session, on Ben's ticket.
  writeFileSync(
    join(userData, 'launches.json'),
    JSON.stringify([{ itemId: 'jira:PLAT-2', purpose: 'qa', app: 'native', handle: 'qa-space' }]),
  );
  mkdirSync(join(userData, 'workspace'));
  writeFileSync(
    join(userData, 'workspace', 'spaces.json'),
    JSON.stringify([{ id: 'qa-space', name: 'QA PLAT-2', folder: scratch, sessionId: 'qa-session' }]),
  );
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({ settings: { autoRefresh: { free: null, claude: null }, terminalApp: 'native' } }),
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

test('a ticket you worked on that someone else, or nobody, holds now lights yellow, open session or not; one you never touched stays dark', async () => {
  // The QA session is open: the row offers Resume.
  const launched = page.getByRole('listitem', { name: LAUNCHED });
  await launched.click({ position: { x: 12, y: 10 } });
  await expect(launched.getByRole('group', { name: 'Primary action' }).getByRole('button').first()).toHaveText(
    'Resume',
  );
  await expect(green(MINE)).toBeVisible();
  await expect(yellow(MINE)).toHaveCount(0);
  await expect(yellow(LAUNCHED)).toBeVisible();
  await expect(green(LAUNCHED)).toHaveCount(0);
  await expect(yellow(HANDED_BACK)).toBeVisible();
  await expect(yellow(LET_GO)).toBeVisible();
  await expect(green(LET_GO)).toHaveCount(0);
  await expect(yellow(NEVER)).toHaveCount(0);
  await expect(green(NEVER)).toHaveCount(0);
  for (const title of [READY, NOBODYS]) {
    await expect(yellow(title)).toHaveCount(0);
    await expect(green(title)).toHaveCount(0);
  }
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
    .toEqual([{ item_id: 'jira:PLAT-1' }, { item_id: 'jira:PLAT-3' }, { item_id: 'jira:PLAT-5' }]);
});

test('yellow rows rank with green ones, above a better-ranked dark row', async () => {
  const rows = page.getByRole('list', { name: 'Intake items' }).getByRole('listitem');
  await expect
    .poll(() => rows.evaluateAll((list) => list.map((row) => row.getAttribute('aria-label'))))
    .toEqual([MINE, LAUNCHED, HANDED_BACK, LET_GO, NEVER, READY, NOBODYS]);
});

test('a ticket you worked on that nobody holds says so; one never worked on, ready to pick up or not, does not', async () => {
  await expect(page.getByRole('listitem', { name: LET_GO })).toContainText('Assigned to: Unassigned');
  await expect(page.getByRole('listitem', { name: MINE })).not.toContainText('Assigned to:');
  await expect(page.getByRole('listitem', { name: NEVER })).toContainText('Assigned to: Ben Leblanc');
  for (const title of [READY, NOBODYS]) {
    await expect(page.getByRole('listitem', { name: title })).toBeVisible();
    await expect(page.getByRole('listitem', { name: title })).not.toContainText('Assigned to:');
  }
});
