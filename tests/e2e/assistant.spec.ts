// The "> " prompt bar and added items, end to end in background mode with a throwaway profile. Claude is off, so the
// bar says so and runs nothing; an added item is seeded into the store the bar would have filled.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { item, seedAdded, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const TICKET = 'Rate-limit the bulk export endpoint';
const ADDED = 'Invented: the export times out on big orgs';
let scratch: string;
let app: ElectronApplication;
let page: Page;

const intakeList = () => page.getByRole('list', { name: 'Intake items' });
/** Intake top to bottom: `# Label` for a group header, the row's title for a row. */
const listed = () =>
  intakeList()
    .locator('h3, li[aria-label]')
    .evaluateAll((nodes) =>
      nodes.map((node) => (node.tagName === 'H3' ? `# ${node.textContent}` : node.getAttribute('aria-label'))),
    );

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-assistant-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  const db = join(userData, 'sagelight.db');
  seedIntake(db, [item('jira', 'PLAT-7', TICKET, 'PLAT')]);
  seedAdded(db, [item('jira', 'PLAT-77', ADDED, 'PLAT', { status: 'In Progress' })]);
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({ settings: { autoRefresh: { free: null, claude: null } } }),
  );
  app = await electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });
  page = await app.firstWindow();
  await page.getByRole('listitem', { name: TICKET }).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('with Claude off, the "> " bar says so under itself and keeps the question', async () => {
  const bar = page.getByRole('textbox', { name: 'Ask Claude' });
  await expect(page.getByText('>', { exact: true })).toBeVisible();

  // `/` focuses the bar from the list.
  await intakeList()
    .getByRole('listitem', { name: TICKET })
    .click({ position: { x: 12, y: 10 } });
  await page.keyboard.press('/');
  await expect(bar).toBeFocused();

  await bar.fill('what is top?');
  await bar.press('Enter');

  await expect(page.getByRole('alert')).toContainText('Claude is off.');
  await expect(bar).toHaveValue('what is top?');
  await expect(page.getByRole('region', { name: "Claude's answer" })).toHaveCount(0);

  // The bar keeps its question and its error across a trip to Settings.
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await nav.getByRole('button', { name: 'Settings' }).click();
  await nav.getByRole('button', { name: 'Intake' }).click();
  await expect(page.getByRole('textbox', { name: 'Ask Claude' })).toHaveValue('what is top?');
  await expect(page.getByRole('alert')).toContainText('Claude is off.');
});

test('an added item sits under Pinned with an "added" badge, and Remove from Intake takes it out', async () => {
  await expect.poll(listed).toEqual(['# Pinned', ADDED, '# Everything else', TICKET]);
  const row = page.getByRole('listitem', { name: ADDED });
  await expect(row.getByText('added', { exact: true })).toBeVisible();

  await row.click({ position: { x: 12, y: 10 } });
  await row.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Remove from Intake/ }).click();

  await expect.poll(listed).toEqual([TICKET]);
});
