// The "finish what you started" rule: a row with the green dot (something the owner is working on) sits above every
// row without one, whatever the ranking says. Seeded, auto-refresh off.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const IDLE = 'Write the onboarding checklist';
const STARTED = 'Retry the webhook on a 502';
const REVIEW = 'Cache the price list';

let scratch: string;
let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-finish-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  // Ranked idle ticket first, the started ticket and the review request after it.
  seedIntake(join(userData, 'sagelight.db'), [
    item('jira', 'PLAT-1', IDLE, 'PLAT', { key: 'PLAT-1', status: 'Backlog', assignment: 'assigned' }),
    item('jira', 'PLAT-2', STARTED, 'PLAT', { key: 'PLAT-2', status: 'In Progress', assignment: 'assigned' }),
    item('github-pr', 'acme/web#7', REVIEW, 'acme/web', {
      repo: 'acme/web',
      number: 7,
      role: 'review-requested',
      author: 'octo-lee',
      approvals: 0,
    }),
  ]);
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({ settings: { autoRefresh: { free: null, claude: null } } }),
  );
  app = await electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });
  page = await app.firstWindow();
  await page.getByRole('listitem', { name: IDLE }).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('green-dot rows sit above a better-ranked row without one, in rank order', async () => {
  const rows = page.getByRole('list', { name: 'Intake items' }).getByRole('listitem');
  await expect(rows).toHaveCount(3);
  expect(await rows.evaluateAll((list) => list.map((row) => row.getAttribute('aria-label')))).toEqual([
    STARTED,
    REVIEW,
    IDLE,
  ]);
  await expect(
    page.getByRole('listitem', { name: STARTED }).getByRole('img', { name: "You're working on this" }),
  ).toBeVisible();
  await expect(
    page.getByRole('listitem', { name: IDLE }).getByRole('img', { name: "You're working on this" }),
  ).toHaveCount(0);
});
