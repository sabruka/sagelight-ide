// Review requested: a PR whose review the review channel asked for in the last 48 hours says so on its row. The
// requests a Claude refresh read from Slack are seeded straight into the profile's database; Claude is off here.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../../src/main/infra/sqlite/database';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const ASKED = 'Debounce the search box on the orders page';
const LINKLESS = 'Retry the receipt email once';
const MESSAGE = 'https://invented.slack.com/archives/C0INVENTED/p1765098000000100';
const STALE = 'Cache feature flags per request';
const QUIET = 'Add the order total to the receipt';

let scratch: string;
let userData: string;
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
  userData = join(scratch, 'profile');
  mkdirSync(userData);
  const dbFile = join(userData, 'sagelight.db');
  seedIntake(dbFile, [pr(88, ASKED), pr(89, STALE), pr(90, QUIET), pr(91, LINKLESS)]);
  const db = openDatabase(dbFile);
  const insert = db.prepare('INSERT INTO review_requests (pr_url, requested_at, message_url) VALUES (?, ?, ?)');
  insert.run('https://github.com/acme/web/pull/88', hoursAgo(3), MESSAGE);
  insert.run('https://github.com/acme/web/pull/89', hoursAgo(50), null);
  insert.run('https://github.com/acme/web/pull/91', hoursAgo(2), null);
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

test('clicking Review requested opens the Slack message that asked, and only when Slack gave its link', async () => {
  const calls = () => {
    const file = join(userData, 'desktop-calls.jsonl');
    if (!existsSync(file)) return [];
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { type: string; url?: string });
  };
  const row = page.getByRole('listitem', { name: ASKED });
  await row.getByRole('button', { name: 'Review requested' }).click();
  await expect.poll(() => calls()).toContainEqual({ type: 'openExternal', url: MESSAGE });
  // The click opens the message, not the PR.
  expect(calls()).not.toContainEqual({ type: 'openExternal', url: 'https://github.com/acme/web/pull/88' });

  const linkless = page.getByRole('listitem', { name: LINKLESS });
  await expect(linkless).toContainText('Review requested');
  await expect(linkless.getByRole('button', { name: 'Review requested' })).toHaveCount(0);
});
