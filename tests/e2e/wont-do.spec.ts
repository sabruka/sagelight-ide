// Close Ticket as Won't Do, end to end with a throwaway profile. Claude is off and SAGELIGHT_FAKE_JIRA_WRITES records
// the write instead of reaching Jira, so nothing is posted or closed anywhere.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const TICKET = 'Retire the old CSV export';
const OTHER = 'Fix the login timeout on the parent portal';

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

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  userData = realpathSync(mkdtempSync(join(tmpdir(), 'sagelight-wont-do-e2e-')));
  writes = join(userData, 'jira-writes.jsonl');
  const onJira = (key: string, title: string) => ({
    ...item('jira', key, title, 'PLAT'),
    url: `https://acme.atlassian.net/browse/${key}`,
  });
  seedIntake(join(userData, 'sagelight.db'), [onJira('PLAT-482', TICKET), onJira('PLAT-483', OTHER)]);
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({ settings: { autoRefresh: { free: null, claude: null } } }),
  );
  app = await electron.launch({
    args: [root],
    env: { ...process.env, SAGELIGHT_USER_DATA: userData, SAGELIGHT_FAKE_JIRA_WRITES: writes },
  });
  page = await app.firstWindow();
  await row(TICKET).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(userData, { recursive: true, force: true });
});

test("the + on a ticket offers Close Ticket as Won't Do, which asks for a comment, posts it, closes and hides the ticket", async () => {
  const ticket = row(TICKET);
  await ticket.click({ position: { x: 12, y: 10 } });
  await ticket.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Close Ticket as Won't Do/ }).click();

  const panel = ticket.getByRole('group', { name: "Close Ticket as Won't Do" });
  await expect(panel).toContainText("Close PLAT-482 as Won't Do?");
  const comment = panel.getByRole('textbox', { name: 'Comment for Jira' });
  await expect(comment).toBeFocused();
  const send = panel.getByRole('button', { name: "Close as Won't Do" });
  await expect(send).toBeDisabled();
  await comment.fill('   ');
  await expect(send).toBeDisabled();
  expect(jiraWrites()).toEqual([]);

  await comment.fill('Superseded by PLAT-500.');
  await comment.press('Meta+Enter');

  await expect(row(TICKET)).toHaveCount(0);
  await expect(row(OTHER)).toBeVisible();
  expect(jiraWrites()).toEqual([
    { type: 'closeWontDo', key: 'PLAT-482', site: 'acme.atlassian.net', comment: 'Superseded by PLAT-500.' },
  ]);
});

test('Escape cancels it and writes nothing', async () => {
  const other = row(OTHER);
  await other.click({ position: { x: 12, y: 10 } });
  await other.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Close Ticket as Won't Do/ }).click();
  const panel = other.getByRole('group', { name: "Close Ticket as Won't Do" });
  await panel.getByRole('textbox', { name: 'Comment for Jira' }).fill('Not now.');
  await page.keyboard.press('Escape');

  await expect(panel).toHaveCount(0);
  expect(jiraWrites()).toHaveLength(1);
});
