// Move Ticket to In Review, end to end with a throwaway profile. Claude is off and SAGELIGHT_FAKE_JIRA_WRITES records
// the write instead of reaching Jira, so nothing moves anywhere.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const STARTED = 'Retire the old CSV export';
const REVIEWING = 'Fix the login timeout on the parent portal';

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

test('the + on a ticket In Review offers no move', async () => {
  await openMore(REVIEWING);
  await expect(page.getByRole('menuitem', { name: /Close Ticket as Won't Do/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Move Ticket to In Review/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('the + on a ticket In Progress offers Move Ticket to In Review, which moves it at once', async () => {
  await openMore(STARTED);
  await page.getByRole('menuitem', { name: /Move Ticket to In Review/ }).click();

  await expect(row(STARTED).getByRole('status')).toHaveText('Moved PLAT-482 to In Review.');
  expect(jiraWrites()).toEqual([{ type: 'moveToInReview', key: 'PLAT-482', site: 'acme.atlassian.net' }]);
});
