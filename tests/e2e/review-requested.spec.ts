// Review requested: a PR whose review the review channel asked for in the last 48 hours says so on its row. The
// requests a Claude refresh read from Slack are seeded straight into the profile's database; Claude is off here.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../../src/main/infra/sqlite/database';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const ASKED = 'Debounce the search box on the orders page';
const STALE = 'Cache feature flags per request';
const QUIET = 'Add the order total to the receipt';

let scratch: string;
let app: ElectronApplication;
let page: Page;

const pr = (number: number, title: string) => ({
  ...item('github-pr', `acme/web#${number}`, title, 'acme/web', {
    repo: 'acme/web',
    number,
    role: 'author',
    draft: false,
    approvals: 0,
    reviewDecision: 'review-required',
  }),
  url: `https://github.com/acme/web/pull/${number}`,
});

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-review-requested-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  const dbFile = join(userData, 'sagelight.db');
  seedIntake(dbFile, [pr(88, ASKED), pr(89, STALE), pr(90, QUIET)]);
  const db = openDatabase(dbFile);
  const insert = db.prepare('INSERT INTO review_requests (pr_url, requested_at) VALUES (?, ?)');
  insert.run('https://github.com/acme/web/pull/88', hoursAgo(3));
  insert.run('https://github.com/acme/web/pull/89', hoursAgo(50));
  db.close();
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({ settings: { autoRefresh: { free: null, claude: null } } }),
  );
  app = await electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });
  page = await app.firstWindow();
  await page.getByRole('listitem', { name: ASKED }).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('a PR asked for in the review channel in the last 48 hours shows Review requested beside Needs approval', async () => {
  const row = (title: string) => page.getByRole('listitem', { name: title });
  await expect(row(ASKED)).toContainText('Needs approval');
  await expect(row(ASKED)).toContainText('Review requested');
  await expect(row(STALE)).toContainText('Needs approval');
  await expect(row(STALE)).not.toContainText('Review requested');
  await expect(row(QUIET)).not.toContainText('Review requested');
});
