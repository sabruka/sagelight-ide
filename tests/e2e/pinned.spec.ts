// The Pinned group and the Slack confidence threshold, end to end in background mode with a throwaway profile, with
// Slack on or off as SLACK_SHOWN says. Intake is seeded with Slack messages the scout scored and one the owner added,
// and auto-refresh is off, so the list stays as seeded.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SLACK_SHOWN } from '../../src/shared/domain';
import { item, seedAdded, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const TICKET = 'Rate-limit the bulk export endpoint';
const SURE = 'Dana: can you approve the rollout plan today?';
const MAYBE = 'Lee: does anyone know why the nightly export failed?';
const AT_THRESHOLD = 'Kim: thoughts on the new lint rule?';
const ADDED = 'Sam: the deploy checklist you asked about';
const TEAM_SURE = 'Ira: can someone review the invented billing PR?';
let scratch: string;
let app: ElectronApplication;
let page: Page;

const slack = (id: string, title: string, certainty: number, certaintyReason: string, isDm = false) =>
  item('slack', id, title, null, { isDm, onCall: false, reviewRequest: false, certainty, certaintyReason });
const tab = (name: string) => page.getByRole('navigation').getByRole('button', { name });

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
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-pinned-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  seedIntake(join(userData, 'sagelight.db'), [
    item('jira', 'PLAT-7', TICKET, 'PLAT'),
    slack('C1-1765100000.0001', MAYBE, 60, 'A general question in a channel the owner reads.'),
    slack('C1-1765100000.0002', AT_THRESHOLD, 50, 'A team-wide question.'),
    slack('D1-1765100000.0003', SURE, 95, 'Dana asks the owner in a DM, unanswered.', true),
    slack('C1-1765100000.0005', TEAM_SURE, 100, 'A review asked of the whole channel.'),
  ]);
  seedAdded(join(userData, 'sagelight.db'), [slack('C2-1765100000.0004', ADDED, 30, 'Added by the owner.')]);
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

test('a DM Claude is 95% sure of sits under Pinned after what you added; a channel-wide ask never does, however sure', async () => {
  test.skip(!SLACK_SHOWN, 'Slack is off');
  // 50% is not above the default threshold of 50, so that message stays out.
  await expect.poll(listed).toEqual(['# Pinned', ADDED, SURE, '# Everything else', TICKET, MAYBE, TEAM_SURE]);
  const badge = page.getByRole('listitem', { name: SURE }).getByText('95%', { exact: true });
  await expect(badge).toBeVisible();
  await badge.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Dana asks the owner in a DM, unanswered.');
});

test('raising the Slack confidence threshold to 96 hides the 95% message without a refresh', async () => {
  test.skip(!SLACK_SHOWN, 'Slack is off');
  await tab('Settings').click();
  const threshold = page.getByLabel('Slack confidence threshold');
  await expect(threshold).toHaveValue('50');
  await threshold.fill('96');
  await threshold.press('Enter');
  await expect
    .poll(() => page.evaluate(() => window.sagelight.settings.get().then((s) => s.slackCertaintyThreshold)))
    .toBe(96);

  await tab('Intake').click();
  await expect.poll(listed).toEqual(['# Pinned', ADDED, '# Everything else', TICKET, TEAM_SURE]);
});

test('Slack messages stay hidden, even one Claude is 95% sure of, while one the owner added shows under Pinned', async () => {
  test.skip(SLACK_SHOWN, 'Slack is on');
  await expect.poll(listed).toEqual(['# Pinned', ADDED, '# Everything else', TICKET]);
  await expect(page.getByRole('list', { name: 'Sources' }).getByText('Slack', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'Slack' })).toHaveCount(0);
});

/** The rows under the Pinned header, top to bottom. */
const pinnedRows = async () => {
  const rows = await listed();
  const start = rows.indexOf('# Pinned');
  if (start === -1) return [];
  const end = rows.findIndex((row, index) => index > start && row?.startsWith('# '));
  return rows.slice(start + 1, end === -1 ? undefined : end);
};
const pinOf = (title: string) =>
  page.evaluate(
    (name) =>
      window.sagelight.intake.getSnapshot().then((s) => s.entries.find((e) => e.item.title === name)?.pin?.pinned),
    title,
  );

test('Pin puts any row under Pinned, after the green Slack message the owner added, and its button turns to Unpin', async () => {
  const ticket = page.getByRole('listitem', { name: TICKET });
  await ticket.click();
  await ticket.getByRole('button', { name: 'Pin' }).click();

  // The newer pin would lead, but a Slack message the owner added is lit green, and green rows lead every group.
  await expect.poll(pinnedRows).toEqual([ADDED, TICKET]);
  await expect(ticket.getByRole('button', { name: 'Unpin' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => pinOf(TICKET)).toBe(true);
});

test('Shift-P unpins the selected row, even one the owner added, and Unpin takes a pinned row back out', async () => {
  await page.getByRole('listitem', { name: ADDED }).click();
  await page.keyboard.press('Shift+P');
  await expect.poll(pinnedRows).toEqual([TICKET]);
  await expect.poll(() => pinOf(ADDED)).toBe(false);

  const ticket = page.getByRole('listitem', { name: TICKET });
  await ticket.click();
  await ticket.getByRole('button', { name: 'Unpin' }).click();
  await expect.poll(pinnedRows).toEqual([]);
  const added = page.getByRole('listitem', { name: ADDED });
  await added.click();
  await expect(added.getByRole('button', { name: 'Pin' })).toHaveAttribute('aria-pressed', 'false');
});

test('Settings hides the row buttons switched off; their shortcuts still work, and switching them on brings them back', async () => {
  const switchFor = (label: string) => page.getByRole('switch', { name: `Show ${label}` });
  await tab('Settings').click();
  for (const label of ['Move up / down', 'Pause', 'Pin', 'Schedule']) {
    await expect(switchFor(label)).toHaveAttribute('aria-checked', 'true');
  }
  await switchFor('Move up / down').click();
  await switchFor('Pin').click();
  await switchFor('Schedule').click();
  await expect(switchFor('Schedule')).toHaveAttribute('aria-checked', 'false');
  await tab('Intake').click();

  const ticket = page.getByRole('listitem', { name: TICKET });
  await ticket.click();
  await expect(ticket.getByRole('button', { name: 'Park' })).toBeVisible();
  for (const name of ['Bump up', 'Bump down', 'Pin', 'Snooze']) {
    await expect(ticket.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await page.keyboard.press('Shift+P');
  await expect.poll(pinnedRows).toEqual([TICKET]);
  // s opens the snooze menu, its button showing only while the menu is open.
  await page.keyboard.press('s');
  await expect(page.getByRole('menu', { name: 'Snooze until' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ticket.getByRole('button', { name: 'Snooze' })).toHaveCount(0);
  await page.keyboard.press('Shift+P');
  await expect.poll(pinnedRows).toEqual([]);

  await tab('Settings').click();
  await switchFor('Move up / down').click();
  await switchFor('Pin').click();
  await switchFor('Schedule').click();
  await expect(switchFor('Schedule')).toHaveAttribute('aria-checked', 'true');
  await tab('Intake').click();
  await ticket.click();
  for (const name of ['Bump up', 'Bump down', 'Pin', 'Snooze']) {
    await expect(ticket.getByRole('button', { name, exact: true })).toBeVisible();
  }
});
