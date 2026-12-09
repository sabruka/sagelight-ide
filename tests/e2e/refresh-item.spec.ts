// The refresh icon on a row reads that one item again at its source, and nothing else. The sandbox's fake `gh` answers
// with SAGELIGHT_FAKE_GH_FIXTURE, rewritten between steps; Claude is off, so a Jira ticket's read fails on its row.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const OLD = 'PLAT-91: old title for the receipt total';
const NEW = 'PLAT-91: show the receipt total in bold';
const TICKET = 'Show the order total on the receipt';
const OTHER = 'Exporter drops rows with unicode names';

const search = JSON.parse(
  readFileSync(join(root, 'src', 'main', 'infra', 'github', 'fixtures', 'search.json'), 'utf8'),
) as { data: { authored: { nodes: Record<string, unknown>[] } } };
/** What `gh` says of acme/web#91 when asked for it alone. */
const answer = (patch: Record<string, unknown>) =>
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

let scratch: string;
let fixture: string;
let ghLog: string;
let app: ElectronApplication;
let page: Page;

const row = (title: string) => page.getByRole('listitem', { name: title });
const refreshRow = async (title: string) => {
  await row(title).hover();
  await row(title).getByRole('button', { name: 'Refresh this item' }).click();
};

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-refresh-item-e2e-'));
  const userData = join(scratch, 'profile');
  mkdirSync(userData);
  fixture = join(scratch, 'gh.json');
  ghLog = join(scratch, 'gh.log');
  writeFileSync(fixture, answer({ title: NEW }));
  seedIntake(join(userData, 'sagelight.db'), [
    item('github-pr', 'acme/web#91', OLD, 'acme/web', { role: 'author', repo: 'acme/web', number: 91 }),
    item('jira', 'PLAT-500', TICKET, 'PLAT', { key: 'PLAT-500', status: 'In Progress' }),
    item('github-issue', 'acme/billing#7', OTHER, 'acme/billing'),
  ]);
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({ settings: { autoRefresh: { free: null, claude: null } } }),
  );
  app = await electron.launch({
    args: [root],
    env: {
      ...process.env,
      SAGELIGHT_USER_DATA: userData,
      SAGELIGHT_FAKE_GH_FIXTURE: fixture,
      SAGELIGHT_FAKE_GH_LOG: ghLog,
    },
  });
  page = await app.firstWindow();
  await row(OLD).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('refreshing a PR reads it alone and updates its row in place', async () => {
  await refreshRow(OLD);

  await expect(row(NEW)).toBeVisible();
  await expect(row(OLD)).toHaveCount(0);
  await expect(row(OTHER)).toBeVisible();
  const calls = readFileSync(ghLog, 'utf8').trim().split('\n');
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain('owner=acme');
  expect(calls[0]).toContain('number=91');
});

test('a PR merged since leaves Intake on its refresh', async () => {
  writeFileSync(fixture, answer({ title: NEW, state: 'MERGED' }));
  await refreshRow(NEW);

  await expect(row(NEW)).toHaveCount(0);
  await expect(row(OTHER)).toBeVisible();
});

test('a read that fails says so on the row and leaves it as it was', async () => {
  await refreshRow(TICKET);

  await expect(row(TICKET).getByText("That didn't work")).toBeVisible();
  await expect(row(TICKET).getByRole('button', { name: 'Refresh this item' })).toBeEnabled();
});
