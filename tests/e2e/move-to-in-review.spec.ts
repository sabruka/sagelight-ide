// Move Ticket to In Review, Move to In QA (and Assign), Assign To…, and a status translated in Settings, end to end with a throwaway profile. Claude is off and SAGELIGHT_FAKE_JIRA_WRITES records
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
const WAITING = "Archive last year's invoices";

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
    onJira('PLAT-486', WAITING, 'Backlog'),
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
  const before = jiraWrites().length;
  await openMore(REVIEWING);
  await page.getByRole('menuitem', { name: /Move to In QA and Assign/ }).click();
  const picker = row(REVIEWING).getByRole('group', { name: 'Move to In QA and Assign' });
  const board = picker.getByRole('list', { name: 'Sprint board' });
  await expect(board.getByRole('button')).toHaveText(['Unassigned', 'Ana Ortiz', 'Sam Quinn']);
  // Cancel holds the focus, not Unassigned: a stray Enter must not clear the assignee.
  await expect(picker.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await board.getByRole('button', { name: 'Sam Quinn' }).click();

  await expect(row(REVIEWING).getByRole('status')).toHaveText('Moved PLAT-483 to In QA and assigned it to Sam Quinn.');
  expect(jiraWrites().slice(before)).toEqual([
    { type: 'moveTicket', key: 'PLAT-483', site: 'acme.atlassian.net', to: 'in-qa', assignee: 'acct-sam' },
  ]);
});

test('someone not on the board: Move to In QA without assigning moves it and leaves the assignee alone', async () => {
  const before = jiraWrites().length;
  await openMore(REVIEWING);
  await page.getByRole('menuitem', { name: /Move to In QA and Assign/ }).click();
  const picker = row(REVIEWING).getByRole('group', { name: 'Move to In QA and Assign' });
  await expect(picker.getByRole('list', { name: 'Sprint board' }).getByRole('button')).toHaveCount(3);
  await picker.getByRole('button', { name: 'Move to In QA without assigning' }).click();

  await expect(row(REVIEWING).getByRole('status')).toHaveText('Moved PLAT-483 to In QA.');
  expect(jiraWrites().slice(before)).toEqual([
    { type: 'moveTicket', key: 'PLAT-483', site: 'acme.atlassian.net', to: 'in-qa' },
  ]);
});

test('Move to In QA and Assign: Unassigned moves it and clears the assignee', async () => {
  const before = jiraWrites().length;
  await openMore(REVIEWING);
  await page.getByRole('menuitem', { name: /Move to In QA and Assign/ }).click();
  const picker = row(REVIEWING).getByRole('group', { name: 'Move to In QA and Assign' });
  await picker.getByRole('list', { name: 'Sprint board' }).getByRole('button', { name: 'Unassigned' }).click();

  await expect(row(REVIEWING).getByRole('status')).toHaveText('Moved PLAT-483 to In QA and unassigned it.');
  expect(jiraWrites().slice(before)).toEqual([
    { type: 'moveTicket', key: 'PLAT-483', site: 'acme.atlassian.net', to: 'in-qa', assignee: null },
  ]);
});

test("every ticket offers Assign To…, after the moves and before Close Ticket as Won't Do", async () => {
  for (const title of [STARTED, REVIEWING, TESTING]) {
    await openMore(title);
    const items = page.getByRole('menu').getByRole('menuitem');
    const labels = await items.allTextContents();
    const assign = labels.findIndex((label) => label.startsWith('Assign To…'));
    expect(assign).toBeGreaterThan(-1);
    expect(labels[assign]).toBe('Assign To…Hands it to someone on the sprint board, or to nobody');
    expect(
      labels.slice(0, assign).every((label) => label.startsWith('Move') || label.startsWith('Close Ticket as Done')),
    ).toBe(true);
    expect(labels[assign + 1]).toMatch(/^Close Ticket as Won't Do/);
    await page.keyboard.press('Escape');
  }
});

test('Assign To… offers Unassigned, then the sprint board, and hands the ticket to the one picked', async () => {
  const before = jiraWrites().length;
  await openMore(STARTED);
  await page.getByRole('menuitem', { name: /Assign To…/ }).click();
  const picker = row(STARTED).getByRole('group', { name: 'Assign To…' });
  await expect(picker.getByText('Assign PLAT-482 to:')).toBeVisible();
  const board = picker.getByRole('list', { name: 'Sprint board' });
  await expect(board.getByRole('button')).toHaveText(['Unassigned', 'Ana Ortiz', 'Sam Quinn']);
  await expect(picker.getByRole('button', { name: /without assigning/ })).toHaveCount(0);
  await expect(picker.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await board.getByRole('button', { name: 'Ana Ortiz' }).click();

  await expect(row(STARTED).getByRole('status')).toHaveText('Assigned PLAT-482 to Ana Ortiz.');
  expect(jiraWrites().slice(before)).toEqual([
    { type: 'assignTicket', key: 'PLAT-482', site: 'acme.atlassian.net', assignee: 'acct-ana' },
  ]);
});

test('Assign To… Unassigned hands the ticket to nobody', async () => {
  const before = jiraWrites().length;
  await openMore(TESTING);
  await page.getByRole('menuitem', { name: /Assign To…/ }).click();
  const picker = row(TESTING).getByRole('group', { name: 'Assign To…' });
  await picker.getByRole('list', { name: 'Sprint board' }).getByRole('button', { name: 'Unassigned' }).click();

  await expect(row(TESTING).getByRole('status')).toHaveText('Unassigned PLAT-485.');
  expect(jiraWrites().slice(before)).toEqual([
    { type: 'assignTicket', key: 'PLAT-485', site: 'acme.atlassian.net', assignee: null },
  ]);
});

test('Assign To…: Cancel, Escape and a stray Enter close the picker without a write', async () => {
  const before = jiraWrites().length;
  await openMore(TESTING);
  await page.getByRole('menuitem', { name: /Assign To…/ }).click();
  const picker = row(TESTING).getByRole('group', { name: 'Assign To…' });
  await expect(picker.getByRole('list', { name: 'Sprint board' }).getByRole('button')).toHaveCount(3);
  await picker.getByRole('button', { name: 'Cancel' }).click();
  await expect(picker).toHaveCount(0);

  await openMore(TESTING);
  await page.getByRole('menuitem', { name: /Assign To…/ }).click();
  await expect(picker.getByRole('list', { name: 'Sprint board' }).getByRole('button')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);

  // The picker opens with Cancel focused, so Enter cancels instead of clearing the assignee.
  await openMore(TESTING);
  await page.getByRole('menuitem', { name: /Assign To…/ }).click();
  await expect(picker.getByRole('list', { name: 'Sprint board' }).getByRole('button')).toHaveCount(3);
  await expect(picker.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(picker).toHaveCount(0);
  expect(jiraWrites()).toHaveLength(before);
});

test('the + on a ticket In Progress offers Move Ticket to In Review, which moves it at once', async () => {
  const before = jiraWrites().length;
  await openMore(STARTED);
  await page.getByRole('menuitem', { name: /Move Ticket to In Review/ }).click();

  await expect(row(STARTED).getByRole('status')).toHaveText('Moved PLAT-482 to In Review.');
  expect(jiraWrites().slice(before)).toEqual([
    { type: 'moveTicket', key: 'PLAT-482', site: 'acme.atlassian.net', to: 'in-review' },
  ]);
});

test('the + on a ticket In QA offers Close Ticket as Done, which moves it to Done at once', async () => {
  const before = jiraWrites().length;
  await openMore(TESTING);
  await expect(page.getByRole('menuitem', { name: /Move to In QA/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: /Close Ticket as Done/ }).click();

  await expect(row(TESTING).getByRole('status')).toHaveText('Moved PLAT-485 to Done.');
  expect(jiraWrites().slice(before)).toEqual([
    { type: 'moveTicket', key: 'PLAT-485', site: 'acme.atlassian.net', to: 'done' },
  ]);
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

test('without the Jira API set up, the flow steps show greyed out, saying why, and write nothing', async () => {
  const before = jiraWrites().length;
  await openMore(WAITING);
  const select = page.getByRole('menuitem', { name: /Move to Selected for Development/ });
  await expect(select).toHaveAttribute('aria-disabled', 'true');
  await expect(select).toContainText('Requires Jira API setup (Settings → Jira)');
  await select.click({ force: true });
  await page.keyboard.press('Escape');

  await openMore(REVIEWING);
  await expect(page.getByRole('menuitem', { name: /Move back to In Development/ })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  // Move Ticket's own moves still work without the API, through Claude.
  await expect(page.getByRole('menuitem', { name: /Move to In QA(?! and Assign)/ })).not.toHaveAttribute(
    'aria-disabled',
  );
  await page.keyboard.press('Escape');
  expect(jiraWrites().length).toBe(before);
});

test("in the smallest window, every row's + menu fits inside the list, its first item in view and its last reachable", async () => {
  const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getSize());
  // The window's minimum size: the list is too short for a ticket's whole menu above or below most rows.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(900, 600));
  await expect.poll(() => page.evaluate(() => window.innerHeight)).toBeLessThan(600);
  const inView = (item: ReturnType<Page['getByRole']>) =>
    item.evaluate((el) => {
      const { left, right, top, bottom } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
    });
  try {
    for (const title of [STARTED, REVIEWING, DOING, TESTING, WAITING]) {
      await openMore(title);
      const menu = page.getByRole('menu', { name: 'More actions' });
      const items = menu.getByRole('menuitem');
      // The first item would sit under the page header if the menu ran past the top of the list.
      expect(await inView(items.first()), `${title}: first item`).toBe(true);
      const list = (await page.locator('[data-popover-bounds]').boundingBox())!;
      const box = (await menu.locator('..').boundingBox())!;
      expect(box.y, `${title}: menu top`).toBeGreaterThanOrEqual(list.y);
      expect(box.y + box.height, `${title}: menu bottom`).toBeLessThanOrEqual(list.y + list.height);
      await items.last().scrollIntoViewIfNeeded();
      expect(await inView(items.last()), `${title}: last item`).toBe(true);
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
    }
  } finally {
    await app.evaluate(
      ({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0]!.setSize(width!, height!),
      size,
    );
  }
});
