// Jira over its REST API: rows re-read, tickets moved and reassigned through a fake Jira server, and the Settings section. One launch
// serves the whole file; Claude is off and the app talks to the fake, never to a real Jira.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeJira, type FakeJira } from './fake-jira';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');

test.describe.configure({ mode: 'serial' });

let scratch: string;
let fake: FakeJira;
let app: ElectronApplication;
let page: Page;

const TICKET = 'Show the order total on the receipt';
const row = () => page.getByRole('listitem', { name: new RegExp(TICKET) });
const REVIEWING = 'Fix the login timeout on the parent portal';
const reviewing = () => page.getByRole('listitem', { name: new RegExp(REVIEWING) });
const WAITING = 'Retire the old CSV export';
const waiting = () => page.getByRole('listitem', { name: new RegExp(WAITING) });

test.beforeAll(async () => {
  fake = await startFakeJira();
  fake.issues.set('PLAT-500', {
    key: 'PLAT-500',
    summary: TICKET,
    status: 'In Review',
    category: 'indeterminate',
    assignee: { accountId: 'acct-owner', displayName: 'Owner Invented' },
    sprint: { name: 'Sprint 1', state: 'active' },
    flagged: false,
    development: null,
    updated: '2026-12-08T09:00:00.000Z',
  });
  fake.issues.set('PLAT-501', {
    key: 'PLAT-501',
    summary: REVIEWING,
    status: 'In Review',
    category: 'indeterminate',
    assignee: { accountId: 'acct-owner', displayName: 'Owner Invented' },
    sprint: { name: 'Sprint 1', state: 'active' },
    flagged: false,
    development: null,
    updated: '2026-12-08T09:00:00.000Z',
  });
  fake.transitions.set('PLAT-501', [{ id: '51', name: 'Send to QA', to: 'In QA' }]);
  fake.issues.set('PLAT-502', {
    key: 'PLAT-502',
    summary: WAITING,
    status: 'Backlog',
    category: 'new',
    assignee: { accountId: 'acct-owner', displayName: 'Owner Invented' },
    sprint: { name: 'Sprint 1', state: 'active' },
    flagged: false,
    development: null,
    updated: '2026-12-08T09:00:00.000Z',
  });
  fake.transitions.set('PLAT-502', [
    { id: '61', name: 'Select', to: 'Selected for Development' },
    { id: '62', name: 'Unselect', to: 'Backlog' },
  ]);
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-jira-api-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  const ticket = item('jira', 'PLAT-500', TICKET, 'PLAT', {
    key: 'PLAT-500',
    status: 'In Progress',
    statusCategory: 'in-progress',
    assignment: 'assigned',
  });
  const second = item('jira', 'PLAT-501', REVIEWING, 'PLAT', {
    key: 'PLAT-501',
    status: 'In Review',
    statusCategory: 'in-progress',
    assignment: 'assigned',
  });
  const third = item('jira', 'PLAT-502', WAITING, 'PLAT', {
    key: 'PLAT-502',
    status: 'Backlog',
    statusCategory: 'to-do',
    assignment: 'assigned',
  });
  seedIntake(join(userData, 'sagelight.db'), [
    { ...ticket, url: 'https://acme.atlassian.net/browse/PLAT-500' },
    { ...second, url: 'https://acme.atlassian.net/browse/PLAT-501' },
    { ...third, url: 'https://acme.atlassian.net/browse/PLAT-502' },
  ]);
  const fixture = join(scratch, 'gh.json');
  writeFileSync(fixture, JSON.stringify({ data: { viewer: { login: 'owner-invented' } } }));
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({
      settings: {
        jira: { site: 'https://acme.atlassian.net', email: 'owner@example.test' },
        autoRefresh: { free: 5, claude: null },
      },
    }),
  );
  app = await electron.launch({
    args: [root],
    env: {
      ...process.env,
      SAGELIGHT_USER_DATA: userData,
      SAGELIGHT_CLAUDE: 'off',
      SAGELIGHT_FAKE_JIRA_API: fake.url,
      // Writes go to the fake Jira through the API, not to the recorder playwright.config.ts sets for every spec.
      SAGELIGHT_FAKE_JIRA_WRITES: '',
      SAGELIGHT_FAKE_GH_FIXTURE: fixture,
    },
  });
  page = await app.firstWindow();
  await row().waitFor();
});

test.afterAll(async () => {
  await app?.close();
  await fake?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('a free refresh updates the status badge through the API', async () => {
  await expect(row().getByText('In Review')).toBeVisible();
  expect(fake.requests.some((r) => r.method === 'POST' && r.path === '/rest/api/3/search/jql')).toBe(true);
});

test('↻ reads the ticket through the API', async () => {
  const fresh = fake.issues.get('PLAT-500')!;
  fake.issues.set('PLAT-500', { ...fresh, status: 'In QA' });
  await row().hover();
  await row().getByRole('button', { name: 'Refresh this item' }).click();
  await expect(row().getByText('In QA')).toBeVisible();
});

test('with the API refusing, ↻ falls back to Claude', async () => {
  fake.failWith = 401;
  try {
    await row().hover();
    await row().getByRole('button', { name: 'Refresh this item' }).click();
    await expect(row().getByText("That didn't work")).toBeVisible();
    await expect(row()).toContainText('SAGELIGHT_CLAUDE=off');
  } finally {
    fake.failWith = null;
  }
});

test('Settings tests the Jira connection', async () => {
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
  const section = page.getByRole('region', { name: 'Jira' });
  await expect(section.getByRole('textbox', { name: 'Jira site' })).toHaveValue('https://acme.atlassian.net');
  await expect(section.getByRole('textbox', { name: 'Atlassian email' })).toHaveValue('owner@example.test');
  await section.getByRole('button', { name: 'Test connection' }).click();
  await expect(section.getByText('Connected as Owner Invented')).toBeVisible();
  expect(fake.requests.map((r) => r.path)).toContain('/rest/api/3/myself');
});

test('Move to In QA and Assign goes through the API', async () => {
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Intake' }).click();
  await reviewing().click({ position: { x: 12, y: 10 } });
  await reviewing().getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Move to In QA and Assign/ }).click();
  const picker = reviewing().getByRole('group', { name: 'Move to In QA and Assign' });
  await picker.getByRole('list', { name: 'Sprint board' }).getByRole('button', { name: 'Ana Ortiz' }).click();

  await expect(reviewing().getByRole('status')).toHaveText('Moved PLAT-501 to In QA and assigned it to Ana Ortiz.');
  const writes = fake.requests.filter((r) => r.method !== 'GET' && r.path.startsWith('/rest/api/3/issue/PLAT-501/'));
  expect(writes).toEqual([
    { method: 'POST', path: '/rest/api/3/issue/PLAT-501/transitions', body: { transition: { id: '51' } } },
    { method: 'PUT', path: '/rest/api/3/issue/PLAT-501/assignee', body: { accountId: 'acct-ana' } },
  ]);
  await expect(reviewing().getByText('In QA', { exact: true })).toBeVisible();
});

test('the + steps a Backlog ticket to Selected for Development and back through the API, offering only what applies', async () => {
  const menu = async () => {
    await waiting().click({ position: { x: 12, y: 10 } });
    await waiting().getByRole('button', { name: 'More actions' }).click();
    return page.getByRole('menu').getByRole('menuitem');
  };
  let items = await menu();
  await expect(items.filter({ hasText: /^Move/ })).toHaveText([/^Move to Selected for Development/]);
  // While Jira takes its time, the menu is gone and the + spins.
  let answer = () => {};
  fake.held = new Promise((resolve) => (answer = resolve));
  await items.filter({ hasText: 'Move to Selected for Development' }).click();
  await expect(page.getByRole('menu')).toBeHidden();
  const plus = waiting().getByRole('button', { name: 'More actions' });
  await expect(plus).toHaveAttribute('aria-busy', 'true');
  await expect(plus).toBeDisabled();
  fake.held = null;
  answer();
  await expect(plus).not.toHaveAttribute('aria-busy');

  await expect(waiting().getByRole('status')).toHaveText('Moved PLAT-502 to Selected for Development.');
  const steps = () =>
    fake.requests.filter((r) => r.method === 'POST' && r.path === '/rest/api/3/issue/PLAT-502/transitions');
  expect(steps()).toEqual([
    { method: 'POST', path: '/rest/api/3/issue/PLAT-502/transitions', body: { transition: { id: '61' } } },
  ]);
  await expect(waiting().getByText('Selected for Development', { exact: true })).toBeVisible();

  items = await menu();
  await expect(items.filter({ hasText: /^Move/ })).toHaveText([/^Move to In Development/, /^Move back to Backlog/]);
  await expect(items.filter({ hasText: /^Move/ }).first()).not.toHaveAttribute('aria-disabled');
  await items.filter({ hasText: 'Move back to Backlog' }).click();

  await expect(waiting().getByRole('status')).toHaveText('Moved PLAT-502 to Backlog.');
  expect(steps().at(-1)).toEqual({
    method: 'POST',
    path: '/rest/api/3/issue/PLAT-502/transitions',
    body: { transition: { id: '62' } },
  });
});

test('Assign To… Unassigned clears the assignee through the API, after one read', async () => {
  await reviewing().click({ position: { x: 12, y: 10 } });
  await reviewing().getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Assign To…/ }).click();
  const picker = reviewing().getByRole('group', { name: 'Assign To…' });
  const board = picker.getByRole('list', { name: 'Sprint board' });
  await expect(board.getByRole('button', { name: 'Ana Ortiz' })).toBeVisible();
  const before = fake.requests.length;
  await board.getByRole('button', { name: 'Unassigned' }).click();

  await expect(reviewing().getByRole('status')).toHaveText('Unassigned PLAT-501.');
  const onTicket = fake.requests.slice(before).filter((r) => r.path.startsWith('/rest/api/3/issue/PLAT-501/'));
  expect(onTicket).toEqual([
    { method: 'GET', path: '/rest/api/3/issue/PLAT-501/transitions', body: null },
    { method: 'PUT', path: '/rest/api/3/issue/PLAT-501/assignee', body: { accountId: null } },
  ]);
  expect(fake.issues.get('PLAT-501')!.assignee).toBeNull();
  // The owner worked on it, and nobody holds it now: the re-read row says so.
  await expect(reviewing().getByText('Assigned to: Unassigned', { exact: true })).toBeVisible();
});

test('with the API refusing the read before the write, Assign To… falls back to Claude and writes nothing', async () => {
  await row().click({ position: { x: 12, y: 10 } });
  await row().getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Assign To…/ }).click();
  const board = row().getByRole('group', { name: 'Assign To…' }).getByRole('list', { name: 'Sprint board' });
  await expect(board.getByRole('button', { name: 'Ana Ortiz' })).toBeVisible();
  const before = fake.requests.length;
  fake.failWith = 401;
  try {
    await board.getByRole('button', { name: 'Ana Ortiz' }).click();
    await expect(row()).toContainText('SAGELIGHT_CLAUDE=off');
    const onTicket = fake.requests.slice(before).filter((r) => r.path.startsWith('/rest/api/3/issue/PLAT-500/'));
    expect(onTicket).toEqual([{ method: 'GET', path: '/rest/api/3/issue/PLAT-500/transitions', body: null }]);
    expect(fake.issues.get('PLAT-500')!.assignee).toEqual({ accountId: 'acct-owner', displayName: 'Owner Invented' });
  } finally {
    fake.failWith = null;
  }
});
