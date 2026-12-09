// Jira status badges: grey while waiting, green in flight, red when done (it should have left Intake), and a red Has
// Flag on a flagged ticket, by Jira's status category whatever the board names the status. A blue Assigned to on a
// ticket someone else holds, and a blue Author on someone else's PR. Seeded, auto-refresh off.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const WAITING = 'Queue the CSV export';
const MOVING = 'Queue the PDF export';
const DONE = 'Show the order total on the receipt';
const THEIRS = 'Retry the webhook on a 502';
const THEIR_PR = 'Cache the price list';

let scratch: string;
let app: ElectronApplication;
let page: Page;

const ticket = (
  key: string,
  title: string,
  status: string,
  statusCategory: string,
  flagged = false,
  assignedTo: string | null = null,
) => item('jira', key, title, 'PLAT', { key, status, statusCategory, flagged, assignment: 'assigned', assignedTo });
const pr = (number: number, title: string, role: string, author: string) =>
  item('github-pr', `acme/web#${number}`, title, 'acme/web', { repo: 'acme/web', number, role, author, approvals: 1 });
const row = (title: string) => page.getByRole('listitem', { name: title });

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-jira-status-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  seedIntake(join(userData, 'sagelight.db'), [
    ticket('PLAT-1', WAITING, 'Refined', 'to-do'),
    ticket('PLAT-2', MOVING, 'Waiting for Review', 'in-progress', true),
    ticket('PLAT-3', DONE, '*DONE*', 'done'),
    ticket('PLAT-4', THEIRS, 'In Progress', 'in-progress', false, 'Dana Reyes'),
    pr(7, THEIR_PR, 'review-requested', 'octo-lee'),
  ]);
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({ settings: { autoRefresh: { free: null, claude: null } } }),
  );
  app = await electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });
  page = await app.firstWindow();
  await row(WAITING).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test("a ticket's status shows as a badge coloured by Jira's category, and a flagged one says Has Flag", async () => {
  await expect(row(WAITING).getByText('Refined', { exact: true })).toHaveAttribute('data-tone', 'neutral');
  await expect(row(MOVING).getByText('Waiting for Review', { exact: true })).toHaveAttribute('data-tone', 'good');
  await expect(row(MOVING).getByText('Has Flag', { exact: true })).toHaveAttribute('data-tone', 'bad');
  await expect(row(DONE).getByText('*DONE*', { exact: true })).toHaveAttribute('data-tone', 'bad');
  await expect(row(WAITING).getByText('Has Flag', { exact: true })).toHaveCount(0);
});

test("a ticket someone else holds says who, in blue, and so does someone else's PR", async () => {
  await expect(row(THEIRS).getByText('Assigned to: Dana Reyes', { exact: true })).toHaveAttribute('data-tone', 'info');
  await expect(row(THEIR_PR).getByText('Author: octo-lee', { exact: true })).toHaveAttribute('data-tone', 'info');
  await expect(row(WAITING).getByText(/^Assigned to:/)).toHaveCount(0);
});
