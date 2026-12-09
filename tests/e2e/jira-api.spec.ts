// Jira over its REST API: the Settings section, and (in later tests) reads and writes against a fake Jira server. One
// launch serves the whole file; Claude is off and the app talks to the fake, never to a real Jira.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeJira, type FakeJira } from './fake-jira';

const root = join(import.meta.dirname, '..', '..');

test.describe.configure({ mode: 'serial' });

let scratch: string;
let fake: FakeJira;
let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  fake = await startFakeJira();
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-jira-api-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({
      settings: {
        jira: { site: 'https://acme.atlassian.net', email: 'owner@example.test' },
        autoRefresh: { free: null, claude: null },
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
    },
  });
  page = await app.firstWindow();
});

test.afterAll(async () => {
  await app?.close();
  await fake?.close();
  rmSync(scratch, { recursive: true, force: true });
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
