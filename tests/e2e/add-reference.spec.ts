// "Add a Ticket/PR" beside the filters: a PR link read through the sandbox's fake `gh`, a Jira key through a fake Jira
// server. Claude is off, so a row that shows up was read through the APIs alone. Auto-refresh is off, so only the adds
// change the list.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeJira, type FakeJira } from './fake-jira';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const SEEDED = 'Rate-limit the bulk export endpoint';
const PR = 'WIP: split the settings page';
const TICKET = 'Invented: the receipt total rounds down';
const DONE = 'Invented: the invoice footer overlaps';

const search = JSON.parse(
  readFileSync(join(root, 'src', 'main', 'infra', 'github', 'fixtures', 'search.json'), 'utf8'),
) as { data: { authored: { nodes: Record<string, unknown>[] } } };
/** What `gh` says of acme/web#91 when asked for it alone. */
const answer = (patch: Record<string, unknown> = {}) =>
  JSON.stringify({
    data: {
      viewer: { login: 'owner-invented' },
      repository: {
        issueOrPullRequest: {
          __typename: 'PullRequest',
          ...search.data.authored.nodes[1],
          reviewRequests: { nodes: [] },
          ...patch,
        },
      },
    },
  });

test.describe.configure({ mode: 'serial' });

let scratch: string;
let fixture: string;
let fake: FakeJira;
let app: ElectronApplication;
let page: Page;

const intakeList = () => page.getByRole('list', { name: 'Intake items' });
/** Intake top to bottom: `# Label` for a group header, the row's label for a row. */
const listed = () =>
  intakeList()
    .locator('h3, li[aria-label]')
    .evaluateAll((nodes) =>
      nodes.map((node) => (node.tagName === 'H3' ? `# ${node.textContent}` : node.getAttribute('aria-label'))),
    );
const field = () => page.getByRole('textbox', { name: 'PR link or Jira ticket' });
const add = async (reference: string) => {
  if (!(await field().isVisible())) await page.getByRole('button', { name: 'Add a Ticket/PR' }).click();
  await field().fill(reference);
  await field().press('Enter');
};

test.beforeAll(async () => {
  fake = await startFakeJira();
  fake.issues.set('PLAT-600', {
    key: 'PLAT-600',
    summary: TICKET,
    status: 'In Development',
    category: 'indeterminate',
    assignee: { accountId: 'acct-someone', displayName: 'Ana Invented' },
    sprint: null,
    flagged: false,
    development: null,
    updated: '2026-12-08T09:00:00.000Z',
  });
  fake.issues.set('PLAT-601', {
    key: 'PLAT-601',
    summary: DONE,
    status: 'Done',
    category: 'done',
    assignee: { accountId: 'acct-owner', displayName: 'Owner Invented' },
    sprint: null,
    flagged: false,
    development: null,
    updated: '2026-12-08T09:00:00.000Z',
  });
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-add-reference-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  fixture = join(scratch, 'gh.json');
  writeFileSync(fixture, answer());
  seedIntake(join(userData, 'sagelight.db'), [item('jira', 'GG-1', SEEDED, 'GG', { key: 'GG-1', status: 'To Do' })]);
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
      SAGELIGHT_FAKE_GH_FIXTURE: fixture,
    },
  });
  page = await app.firstWindow();
  await page.getByRole('listitem', { name: new RegExp(SEEDED) }).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  await fake?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('a Jira key, in any case, adds the ticket through the Jira API, pinned at the top', async () => {
  await add('plat-600');
  await expect(field()).toBeHidden();
  await expect
    .poll(listed)
    .toEqual(['# Pinned', expect.stringContaining(TICKET), '# Everything else', expect.stringContaining(SEEDED)]);
  expect(fake.requests.some((r) => r.method === 'POST' && r.path === '/rest/api/3/search/jql')).toBe(true);
  const ticket = page.getByRole('listitem', { name: new RegExp(TICKET) });
  await expect(ticket.getByRole('button', { name: 'Unpin' })).toHaveAttribute('aria-pressed', 'true');
});

test('a PR link adds the PR through gh, pinned above the ticket added before it', async () => {
  await add('https://github.com/acme/web/pull/91/files');
  await expect(field()).toBeHidden();
  await expect
    .poll(listed)
    .toEqual([
      '# Pinned',
      expect.stringContaining(PR),
      expect.stringContaining(TICKET),
      '# Everything else',
      expect.stringContaining(SEEDED),
    ]);
});

test('text that is neither, a merged PR and an unknown ticket each say why, adding nothing', async () => {
  await add('the receipt bug');
  await expect(page.getByRole('alert')).toHaveText('Paste a GitHub PR link or a Jira ticket key, such as PLAT-123.');
  writeFileSync(fixture, answer({ state: 'MERGED' }));
  await add('https://github.com/acme/web/pull/91');
  await expect(page.getByRole('alert')).toHaveText('acme/web#91 is merged.');
  await add('PLAT-999');
  await expect(page.getByRole('alert')).toHaveText('Jira has no PLAT-999, or you cannot see it.');
  await field().press('Escape');
  await expect(field()).toBeHidden();
  expect(await listed()).toHaveLength(5);
});

test('an added Done ticket leads with Remove from Intake, which takes it out', async () => {
  await add('PLAT-601');
  const done = page.getByRole('listitem', { name: new RegExp(DONE) });
  const primary = done.getByRole('group', { name: 'Primary action' });
  await done.hover();
  await expect(primary.getByRole('button', { name: 'Remove from Intake' })).toBeVisible();
  await primary.getByRole('button', { name: 'Remove from Intake' }).click();
  await expect(done).toHaveCount(0);
  await expect
    .poll(listed)
    .toEqual([
      '# Pinned',
      expect.stringContaining(PR),
      expect.stringContaining(TICKET),
      '# Everything else',
      expect.stringContaining(SEEDED),
    ]);
});
