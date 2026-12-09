// A PR naming a ticket's key sits indented under that ticket, the pair placed where the better-ranked of them was. A
// PR naming two tickets in the list stays flat in their set, with a red warning. Seeded, auto-refresh off.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const PR = 'PLAT-500: add the order total to the receipt';
const ALERT = 'High error rate on payments-api';
const TICKET = 'Show the order total on the receipt';
const BOTH = 'PLAT-601 PLAT-602: share the export queue';
const FIRST = 'Queue the CSV export';
const SECOND = 'Queue the PDF export';

let scratch: string;
let app: ElectronApplication;
let page: Page;

const listed = () =>
  page
    .getByRole('list', { name: 'Intake items' })
    .locator('li[aria-label]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
const row = (title: string) => page.getByRole('listitem', { name: title });
const pr = (id: string, title: string) =>
  item('github-pr', id, title, 'acme/web', { repo: 'acme/web', role: 'author', draft: false, approvals: 0 });

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-nested-prs-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  seedIntake(join(userData, 'sagelight.db'), [
    pr('acme/web#90', PR),
    item('alert', 'datadog:1', ALERT, null),
    item('jira', 'PLAT-500', TICKET, 'PLAT'),
    pr('acme/web#91', BOTH),
    item('jira', 'PLAT-601', FIRST, 'PLAT'),
    item('jira', 'PLAT-602', SECOND, 'PLAT'),
  ]);
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({ settings: { autoRefresh: { free: null, claude: null } } }),
  );
  app = await electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });
  page = await app.firstWindow();
  await row(TICKET).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('a PR sits nested under its ticket, the pair where the PR ranked, and keeps its own controls', async () => {
  // The owner's PRs carry the green dot, so finish what you started puts both sets above the alert.
  await expect.poll(listed).toEqual([TICKET, PR, BOTH, FIRST, SECOND, ALERT]);
  await expect(row(PR)).toHaveAttribute('data-nested', 'true');
  await expect(row(TICKET)).not.toHaveAttribute('data-nested');

  await row(PR).click();
  for (const name of ['Bump up', 'Park', 'Pin', 'Open link']) {
    await expect(row(PR).getByRole('button', { name })).toBeVisible();
  }
});

test('a PR naming two tickets stays flat beside them with a red warning saying why', async () => {
  await expect(row(BOTH)).not.toHaveAttribute('data-nested');
  await expect(
    row(BOTH).getByRole('img', { name: "Names PLAT-601 and PLAT-602, so it can't nest under one ticket" }),
  ).toBeVisible();
  await expect(row(FIRST).getByRole('img', { name: /can't nest/ })).toHaveCount(0);
});
