// The Factory tab: the owner's work items as pets and packages in the five areas of the team's flow. Intake is seeded
// with tickets at several steps and two Slack messages, one the owner added; auto-refresh is off, so it stays as seeded.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SLACK_SHOWN } from '../../src/shared/domain';
import { item, seedAdded, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const BACKLOG = 'Queue the CSV export';
const MINE = 'Show the order total on the receipt';
const THEIRS = 'Retry the webhook on a 502';
const SHIPPED = 'Cache the price list';
const ADDED = 'Sam: the deploy checklist you asked about';
const OTHER = 'Lee: does anyone know why the nightly export failed?';

let scratch: string;
let app: ElectronApplication;
let page: Page;

const ticket = (key: string, title: string, status: string, metadata: Record<string, string | null> = {}) =>
  item('jira', key, title, 'PLAT', { key, status, assignment: 'assigned', assignedTo: null, ...metadata });
const area = (name: string) => page.getByRole('figure', { name: 'Factory floor' }).getByRole('group', { name });
const task = (name: string) => page.getByRole('img', { name, exact: true });

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-factory-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  const db = join(userData, 'sagelight.db');
  seedIntake(db, [
    ticket('PLAT-1', BACKLOG, 'Backlog', { assignment: 'unassigned' }),
    ticket('PLAT-2', MINE, 'In Progress'),
    ticket('PLAT-3', THEIRS, 'In QA', { assignedTo: 'Dana Reyes' }),
    ticket('PLAT-4', SHIPPED, 'Done'),
    item('slack', 'C1-1765100000.0001', OTHER, null),
  ]);
  seedAdded(db, [item('slack', 'C2-1765100000.0004', ADDED, null)]);
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({ settings: { setupDone: true, autoRefresh: { free: null, claude: null } } }),
  );
  app = await electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });
  page = await app.firstWindow();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Factory' }).click();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('the Factory shows the five areas of the flow, left to right', async () => {
  await expect(page.getByRole('heading', { level: 1, name: 'Factory' })).toBeVisible();
  const names = ['Awaiting Development', 'In Development', 'In QA', 'In Review', 'Shipped'];
  const lefts: number[] = [];
  for (const name of names) {
    await expect(area(name)).toBeVisible();
    lefts.push((await area(name).getByText(name, { exact: true }).boundingBox())!.x);
  }
  expect(lefts).toEqual([...lefts].sort((a, b) => a - b));
});

test('work nobody picked up is a package in Awaiting Development, and shipped work a package in Shipped', async () => {
  await expect(
    area('Awaiting Development').getByRole('img', { name: `PLAT-1: ${BACKLOG}, not picked up yet` }),
  ).toBeVisible();
  await expect(area('Shipped').getByRole('img', { name: `PLAT-4: ${SHIPPED}, shipped` })).toBeVisible();
});

test("the owner's own ticket is a pet idling in In Development, and one someone else holds waits in In QA", async () => {
  await expect(area('In Development').getByRole('img', { name: `PLAT-2: ${MINE}, idle` })).toBeVisible();
  await expect(area('In QA').getByRole('img', { name: `PLAT-3: ${THEIRS}, waiting on someone else` })).toBeVisible();
  // A pet wears its task's colour; a package is brown.
  const fills = await task(`PLAT-2: ${MINE}, idle`)
    .locator('rect')
    .evaluateAll((rects) => [...new Set(rects.map((rect) => rect.getAttribute('fill')))]);
  expect(fills).toEqual(expect.arrayContaining([expect.stringMatching(/^hsl\(\d+ 70% 62%\)$/)]));
});

test('a Slack message the owner added is a pet in In Development; any other is a package awaiting, while Slack is on', async () => {
  await expect(area('In Development').getByRole('img', { name: `Slack: ${ADDED}, idle` })).toBeVisible();
  // While Slack is off, Intake hides the messages the owner did not add, and so does the Factory.
  const other = area('Awaiting Development').getByRole('img', { name: `Slack: ${OTHER}, not picked up yet` });
  if (SLACK_SHOWN) await expect(other).toBeVisible();
  else await expect(other).toHaveCount(0);
});

test('hovering a task names it', async () => {
  await expect(task(`PLAT-3: ${THEIRS}, waiting on someone else`).locator('title')).toHaveText(
    `PLAT-3: ${THEIRS}, waiting on someone else`,
  );
});
