// The Pinned group with Slack off (SLACK_SHOWN), end to end in background mode with a throwaway profile. Intake is
// seeded with Slack messages the scout scored and one the owner added, and auto-refresh is off, so the list stays as
// seeded.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { item, seedAdded, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const TICKET = 'Rate-limit the bulk export endpoint';
const SURE = 'Dana: can you approve the rollout plan today?';
const MAYBE = 'Lee: does anyone know why the nightly export failed?';
const AT_THRESHOLD = 'Kim: thoughts on the new lint rule?';
const ADDED = 'Sam: the deploy checklist you asked about';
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

test('Slack messages stay hidden, even one Claude is 95% sure of, while one the owner added shows under Pinned', async () => {
  await expect.poll(listed).toEqual(['# Pinned', ADDED, '# Everything else', TICKET]);
  await expect(page.getByRole('list', { name: 'Sources' }).getByText('Slack', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'Slack' })).toHaveCount(0);
});
