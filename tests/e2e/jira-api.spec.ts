// Jira over its REST API: rows re-read through a fake Jira server, and the Settings section. One launch serves the
// whole file; Claude is off and the app talks to the fake, never to a real Jira.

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
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-jira-api-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  const ticket = item('jira', 'PLAT-500', TICKET, 'PLAT', {
    key: 'PLAT-500',
    status: 'In Progress',
    statusCategory: 'in-progress',
    assignment: 'assigned',
  });
  seedIntake(join(userData, 'sagelight.db'), [{ ...ticket, url: 'https://acme.atlassian.net/browse/PLAT-500' }]);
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
