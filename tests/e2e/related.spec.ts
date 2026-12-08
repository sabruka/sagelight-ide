// Related sets end to end, in background mode with a throwaway profile: a ticket and the PRs naming its key share an
// outline and sit together, each PR nested under the ticket. Intake is seeded and auto-refresh is off, so the list stays as seeded.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
let scratch: string;
let app: ElectronApplication;
let page: Page;

const FIRST_PR = 'PLAT-500: add the order total to the receipt';
const TICKET = 'Show the order total on the receipt';
const SECOND_PR = 'Expose the order total in the API';

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-related-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  seedIntake(join(userData, 'sagelight.db'), [
    item('github-pr', 'acme/web#90', FIRST_PR, 'acme/web'),
    item('alert', 'datadog:1', 'High error rate on payments-api', null),
    item('jira', 'PLAT-7', 'Rate-limit the bulk export endpoint', 'PLAT'),
    item('slack', 'C1-1765100000.0001', 'Can someone look at the flaky checkout test?', null),
    item('jira', 'PLAT-500', TICKET, 'PLAT'),
    item('alert', 'datadog:2', 'Disk almost full on reports-db', null),
    item('github-pr', 'acme/api#12', SECOND_PR, 'acme/api', { branch: 'plat-500-order-total-api' }),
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

test('a ticket and its PRs share an outline and sit together, the ticket first and its PRs nested under it', async () => {
  const rows = page.getByRole('list', { name: 'Intake items' }).getByRole('listitem');
  await expect(rows.first()).toBeVisible();
  const names = await rows.evaluateAll((items) => items.map((li) => li.getAttribute('aria-label')));
  expect(names.slice(0, 3)).toEqual([TICKET, FIRST_PR, SECOND_PR]);
  for (const title of [FIRST_PR, SECOND_PR]) {
    await expect(page.getByRole('listitem', { name: title })).toHaveAttribute('data-nested', 'true');
  }
  for (const title of [FIRST_PR, TICKET, SECOND_PR]) {
    await expect(page.getByRole('listitem', { name: title })).toHaveAttribute('data-set', '0');
  }
  // One outline around the three: the first draws its top, the last its bottom.
  const edges = await Promise.all(
    [TICKET, FIRST_PR, SECOND_PR].map((title) =>
      page.getByRole('listitem', { name: title }).getAttribute('data-set-edge'),
    ),
  );
  expect(edges).toEqual(['first', 'middle', 'last']);
  await expect(page.getByRole('listitem', { name: 'Rate-limit the bulk export endpoint' })).not.toHaveAttribute(
    'data-set',
    /.*/,
  );

  // Sets count only the rows the filters show: alone, the ticket is in no set.
  await page.getByRole('radio', { name: 'Jira' }).click();
  await expect(page.getByRole('listitem', { name: TICKET })).not.toHaveAttribute('data-set', /.*/);
});
