// The Pinned group and the Slack confidence threshold, end to end in background mode with a throwaway profile. Intake is
// seeded with Slack messages the scout scored, and auto-refresh is off, so the list stays as seeded.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const TICKET = 'Rate-limit the bulk export endpoint';
const SURE = 'Dana: can you approve the rollout plan today?';
const MAYBE = 'Lee: does anyone know why the nightly export failed?';
const AT_THRESHOLD = 'Kim: thoughts on the new lint rule?';
let scratch: string;
let app: ElectronApplication;
let page: Page;

const slack = (id: string, title: string, certainty: number, certaintyReason: string) =>
  item('slack', id, title, null, { isDm: false, onCall: false, reviewRequest: false, certainty, certaintyReason });

const intakeList = () => page.getByRole('list', { name: 'Intake items' });
/** Intake top to bottom: `# Label` for a group header, the row's title for a row. */
const listed = () =>
  intakeList()
    .locator('h3, li[aria-label]')
    .evaluateAll((nodes) =>
      nodes.map((node) => (node.tagName === 'H3' ? `# ${node.textContent}` : node.getAttribute('aria-label'))),
    );
const tab = (name: string) => page.getByRole('navigation').getByRole('button', { name });

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-pinned-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  seedIntake(join(userData, 'sagelight.db'), [
    item('jira', 'PLAT-7', TICKET, 'PLAT'),
    slack('C1-1765100000.0001', MAYBE, 60, 'A general question in a channel the owner reads.'),
    slack('C1-1765100000.0002', AT_THRESHOLD, 50, 'A team-wide question.'),
    slack('D1-1765100000.0003', SURE, 95, 'Dana asks the owner by name, unanswered.'),
  ]);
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

test('a Slack message Claude is 95% sure needs you sits under Pinned at the top, with its certainty and why', async () => {
  // 50% is not above the default threshold of 50, so that message stays out.
  await expect.poll(listed).toEqual(['# Pinned', SURE, '# Everything else', TICKET, MAYBE]);

  const badge = page.getByRole('listitem', { name: SURE }).getByText('95%', { exact: true });
  await expect(badge).toBeVisible();
  await badge.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Dana asks the owner by name, unanswered.');
  await expect(page.getByRole('listitem', { name: MAYBE }).getByText('60%', { exact: true })).toBeVisible();
});

test('raising the Slack confidence threshold to 96 hides the 95% message without a refresh', async () => {
  await tab('Settings').click();
  const threshold = page.getByLabel('Slack confidence threshold');
  await expect(threshold).toHaveValue('50');
  await threshold.fill('96');
  await threshold.press('Enter');
  await expect
    .poll(() => page.evaluate(() => window.sagelight.settings.get().then((s) => s.slackCertaintyThreshold)))
    .toBe(96);

  await tab('Intake').click();
  await expect.poll(listed).toEqual([TICKET]);
});
