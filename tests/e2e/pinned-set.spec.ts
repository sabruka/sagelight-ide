// A related set with one pinned member shows pinned as a whole: the ticket the owner added pulls the PR naming its key
// up under Pinned, right after it. Seeded, auto-refresh off, so the list stays as seeded.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { item, seedAdded, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const TICKET = 'Show the order total on the receipt';
const PR = 'PLAT-500: add the order total to the receipt';
const ALERT = 'High error rate on payments-api';

let scratch: string;
let app: ElectronApplication;
let page: Page;

const listed = () =>
  page
    .getByRole('list', { name: 'Intake items' })
    .locator('h3, li[aria-label]')
    .evaluateAll((nodes) =>
      nodes.map((node) => (node.tagName === 'H3' ? `# ${node.textContent}` : node.getAttribute('aria-label'))),
    );

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-pinned-set-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  const db = join(userData, 'sagelight.db');
  seedIntake(db, [item('alert', 'datadog:1', ALERT, null), item('github-pr', 'acme/web#90', PR, 'acme/web')]);
  seedAdded(db, [item('jira', 'PLAT-500', TICKET, 'PLAT')]);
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

test('a pinned ticket pulls its PR under Pinned, after it, in one outline', async () => {
  await expect.poll(listed).toEqual(['# Pinned', TICKET, PR, '# Everything else', ALERT]);
  await expect(page.getByRole('listitem', { name: PR })).toHaveAttribute('data-set-edge', 'last');
});
