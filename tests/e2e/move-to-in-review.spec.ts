// Move Ticket to In Review, Move to In QA (and Assign), and a status translated in Settings, end to end with a throwaway profile. Claude is off and SAGELIGHT_FAKE_JIRA_WRITES records
// the write instead of reaching Jira, so nothing moves anywhere.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const STARTED = 'Retire the old CSV export';
const REVIEWING = 'Fix the login timeout on the parent portal';
const DOING = 'Show the order total on the receipt';
const TESTING = 'Round the cart total to the cent';

let userData: string;
let writes: string;
let app: ElectronApplication;
let page: Page;

const row = (title: string) => page.getByRole('listitem', { name: title });
const jiraWrites = (): unknown[] =>
  existsSync(writes)
    ? readFileSync(writes, 'utf8')
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line) as unknown)
    : [];
const openMore = async (title: string) => {
  await row(title).click({ position: { x: 12, y: 10 } });
  await row(title).getByRole('button', { name: 'More actions' }).click();
};

test.beforeAll(async () => {
  userData = realpathSync(mkdtempSync(join(tmpdir(), 'sagelight-in-review-e2e-')));
  writes = join(userData, 'jira-writes.jsonl');
  const onJira = (key: string, title: string, status: string) => ({
    ...item('jira', key, title, 'PLAT', { key, status, assignment: 'assigned' }),
    url: `https://acme.atlassian.net/browse/${key}`,
  });
  seedIntake(join(userData, 'sagelight.db'), [
    onJira('PLAT-482', STARTED, 'In Progress'),
    onJira('PLAT-483', REVIEWING, 'In Review'),
    onJira('PLAT-484', DOING, 'Doing'),
    onJira('PLAT-485', TESTING, 'In QA'),
  ]);
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({ settings: { autoRefresh: { free: null, claude: null }, terminalApp: 'native' } }),
  );
  app = await electron.launch({
    args: [root],
    env: { ...process.env, SAGELIGHT_USER_DATA: userData, SAGELIGHT_FAKE_JIRA_WRITES: writes },
  });
  page = await app.firstWindow();
  await row(STARTED).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(userData, { recursive: true, force: true });
});

test('the + on a ticket In Review offers Move to In QA, and no Move Ticket to In Review', async () => {
  await openMore(REVIEWING);
  await expect(page.getByRole('menuitem', { name: /Close Ticket as Won't Do/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Move Ticket to In Review/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: /Move to In QA(?! and Assign)/ }).click();

  await expect(row(REVIEWING).getByRole('status')).toHaveText('Moved PLAT-483 to In QA.');
  expect(jiraWrites()).toEqual([{ type: 'moveTicket', key: 'PLAT-483', site: 'acme.atlassian.net', to: 'in-qa' }]);
});

test('Move to In QA and Assign offers the sprint board, and hands the ticket to the one picked', async () => {
  await openMore(REVIEWING);
  await page.getByRole('menuitem', { name: /Move to In QA and Assign/ }).click();
  const picker = row(REVIEWING).getByRole('group', { name: 'Move to In QA and Assign' });
  const board = picker.getByRole('list', { name: 'Sprint board' });
  await expect(board.getByRole('button')).toHaveText(['Ana Ortiz', 'Sam Quinn']);
  await board.getByRole('button', { name: 'Sam Quinn' }).click();

  await expect(row(REVIEWING).getByRole('status')).toHaveText('Moved PLAT-483 to In QA and assigned it to Sam Quinn.');
  expect(jiraWrites().at(-1)).toEqual({
    type: 'moveTicket',
    key: 'PLAT-483',
    site: 'acme.atlassian.net',
    to: 'in-qa',
    assignee: 'acct-sam',
  });
});

test('someone not on the board: Move to In QA without assigning moves it and leaves the assignee alone', async () => {
  await openMore(REVIEWING);
  await page.getByRole('menuitem', { name: /Move to In QA and Assign/ }).click();
  const picker = row(REVIEWING).getByRole('group', { name: 'Move to In QA and Assign' });
  await expect(picker.getByRole('list', { name: 'Sprint board' }).getByRole('button')).toHaveCount(2);
  await picker.getByRole('button', { name: 'Move to In QA without assigning' }).click();

  await expect(row(REVIEWING).getByRole('status')).toHaveText('Moved PLAT-483 to In QA.');
  expect(jiraWrites().at(-1)).toEqual({ type: 'moveTicket', key: 'PLAT-483', site: 'acme.atlassian.net', to: 'in-qa' });
});

test('the + on a ticket In Progress offers Move Ticket to In Review, which moves it at once', async () => {
  await openMore(STARTED);
  await page.getByRole('menuitem', { name: /Move Ticket to In Review/ }).click();

  await expect(row(STARTED).getByRole('status')).toHaveText('Moved PLAT-482 to In Review.');
  expect(jiraWrites().at(-1)).toEqual({
    type: 'moveTicket',
    key: 'PLAT-482',
    site: 'acme.atlassian.net',
    to: 'in-review',
  });
});

test('the + on a ticket In QA offers Close Ticket as Done, which moves it to Done at once', async () => {
  await openMore(TESTING);
  await expect(page.getByRole('menuitem', { name: /Move to In QA/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: /Close Ticket as Done/ }).click();

  expect(jiraWrites().at(-1)).toEqual({ type: 'moveTicket', key: 'PLAT-485', site: 'acme.atlassian.net', to: 'done' });
});

test('a status translated to In Progress in Settings offers the move too, keeping its own name on the badge', async () => {
  await openMore(DOING);
  await expect(page.getByRole('menuitem', { name: /Move Ticket to In Review/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  const nav = page.getByRole('navigation', { name: 'Primary' });
  await nav.getByRole('button', { name: 'Settings' }).click();
  const field = page
    .getByRole('region', { name: 'Status translations' })
    .getByRole('textbox', { name: 'Also means In Progress' });
  await field.fill('Doing, WIP');
  await field.press('Enter');
  await expect(field).toHaveValue('Doing, WIP');
  await nav.getByRole('button', { name: 'Intake' }).click();

  await expect(row(DOING).getByText('Doing', { exact: true })).toBeVisible();
  await openMore(DOING);
  await expect(page.getByRole('menuitem', { name: /Move Ticket to In Review/ })).toBeVisible();
  await page.keyboard.press('Escape');
});
