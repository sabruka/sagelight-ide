// A PR's Claude actions go into the Claude session open on the ticket it nests under, whatever that ticket's own row
// leads with. End to end in background mode with a throwaway profile: GG-1300 is In Review with an approved PR GitHub
// would merge, so its row leads with Merge PR, and its Workspace Space from an earlier run is still remembered, so
// Sagelight reopens it at launch. The sandbox fake `gh` serves the PRs and the comments waiting on the owner; a fake
// `claude` (fake-claude.ts) runs in the Space and logs each line it reads.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fakeClaude, loggedBy } from './fake-claude';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const TICKET = 'Grade chosen when re-importing a synced Clever class is reverted';
const MINE = 'Lock the grade for synced Clever imports';
const ASKED = 'Show the locked grade on the class page';

const prUrl = (number: number) => `https://github.com/acme/app/pull/${number}`;

/** A PR in acme/app: the owner's, approved and mergeable with optional checks failing, unless overridden. */
const prNode = (number: number, title: string, branch: string, overrides: object = {}) => ({
  number,
  title,
  url: prUrl(number),
  createdAt: '2026-12-20T10:00:00Z',
  updatedAt: '2026-12-22T10:00:00Z',
  body: 'Invented for the e2e run.',
  state: 'OPEN',
  isDraft: false,
  reviewDecision: 'APPROVED',
  mergeStateStatus: 'UNSTABLE',
  baseRefName: 'main',
  headRefName: branch,
  repository: {
    nameWithOwner: 'acme/app',
    squashMergeAllowed: true,
    mergeCommitAllowed: true,
    rebaseMergeAllowed: false,
  },
  author: { login: 'owner-invented' },
  comments: { totalCount: 1 },
  commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] },
  latestOpinionatedReviews: {
    nodes: [{ state: 'APPROVED', submittedAt: '2026-12-22T09:00:00Z', author: { login: 'alex-invented' } }],
  },
  ...overrides,
});

let scratch: string;
let userData: string;
let claudeLog: string;
let app: ElectronApplication;
let page: Page;

const row = (title: string) => page.getByRole('listitem', { name: title });
const select = (title: string) => row(title).click({ position: { x: 12, y: 10 } });
const primaryOf = (title: string) =>
  row(title).getByRole('group', { name: 'Primary action' }).getByRole('button').first();
const tab = (name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true });
const spaces = () => page.getByRole('list', { name: 'Spaces' }).getByRole('listitem');
const space = (name: string) => spaces().filter({ hasText: name });
const lines = () => loggedBy(claudeLog).flatMap((entry) => (entry.line === undefined ? [] : [entry.line]));
/** The hook events the Space's Claude has fired, in order. */
const hookEvents = () => {
  const dir = join(userData, 'workspace', 'events');
  return readdirSync(dir)
    .flatMap((file) => readFileSync(join(dir, file), 'utf8').split('\n'))
    .filter(Boolean)
    .map((line) => (JSON.parse(line) as { hook_event_name: string }).hook_event_name);
};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'sagelight-parent-session-e2e-')));
  userData = join(scratch, 'profile');
  const folder = join(scratch, 'app');
  const bin = join(scratch, 'bin');
  for (const dir of [userData, folder, bin, join(userData, 'workspace')]) mkdirSync(dir, { recursive: true });
  claudeLog = join(scratch, 'claude.jsonl');
  writeFileSync(join(bin, 'claude'), fakeClaude(claudeLog), { mode: 0o755 });
  seedIntake(join(userData, 'sagelight.db'), [
    item('jira', 'GG-1300', TICKET, 'GG', { status: 'In Review', issueType: 'Bug' }),
  ]);
  // GG-1300's Space from an earlier run, its Claude idle when the app stopped, and the Start that opened it.
  writeFileSync(
    join(userData, 'workspace', 'spaces.json'),
    JSON.stringify([
      { id: 'space-gg', name: 'GG-1300', folder, sessionId: 'session-gg', agent: 'idle', itemId: 'jira:GG-1300' },
    ]),
  );
  writeFileSync(
    join(userData, 'launches.json'),
    JSON.stringify([{ itemId: 'jira:GG-1300', purpose: 'pick-up', app: 'native', handle: 'space-gg' }]),
  );
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({
      settings: {
        setupDone: true,
        autoRefresh: { free: null, claude: null },
        workspaceMap: { GG: folder, 'acme/app': folder },
        terminalApp: 'native',
      },
    }),
  );
  const search = join(scratch, 'search.json');
  writeFileSync(
    search,
    JSON.stringify({
      data: {
        reviewRequested: {
          nodes: [
            prNode(4001, ASKED, 'GG-1300-show-grade', {
              reviewDecision: 'REVIEW_REQUIRED',
              mergeStateStatus: 'BLOCKED',
              author: { login: 'sam-invented' },
              latestOpinionatedReviews: { nodes: [] },
            }),
          ],
        },
        authored: { nodes: [prNode(3999, MINE, 'bugfix/GG-1300_LockGradeForSyncedCleverImport')] },
        assigned: { nodes: [] },
      },
    }),
  );
  // The owner's PR has an unresolved bot thread; the PR they are asked to review isn't approved, so nobody asks.
  const answers = join(scratch, 'comments.json');
  writeFileSync(
    answers,
    JSON.stringify({
      data: {
        pr0: {
          pullRequest: {
            author: { login: 'owner-invented' },
            comments: { nodes: [] },
            reviews: { nodes: [] },
            reviewThreads: {
              nodes: [
                {
                  isResolved: false,
                  comments: {
                    nodes: [
                      {
                        author: { login: 'coderabbitai' },
                        createdAt: '2026-12-22T09:30:00Z',
                        reactions: { nodes: [] },
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    }),
  );
  app = await electron.launch({
    args: [root],
    env: {
      ...process.env,
      PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
      SAGELIGHT_USER_DATA: userData,
      SAGELIGHT_CLAUDE: 'off',
      SAGELIGHT_FAKE_GH_FIXTURE: search,
      SAGELIGHT_FAKE_GH_COMMENTS: answers,
      SAGELIGHT_FAKE_CLIPBOARD: join(scratch, 'clipboard.json'),
    },
  });
  page = await app.firstWindow();
  await row(TICKET).waitFor();
  await page.evaluate(() => window.sagelight.intake.refreshSource('github'));
  await row(MINE).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('GG-1300: a ticket In Review that leads with Merge PR still takes its PR’s Review Comments in its open Space', async () => {
  // Sagelight reopened the remembered Space at launch, and its Claude is at its prompt.
  await expect.poll(() => loggedBy(claudeLog).at(0)?.argv?.slice(0, 2)).toEqual(['--resume', 'session-gg']);
  await expect.poll(hookEvents).toEqual(['SessionStart']);
  await select(TICKET);
  await expect(primaryOf(TICKET)).toHaveText('Merge PR');

  await select(MINE);
  await expect(row(MINE)).toHaveAttribute('data-nested', 'true');
  await expect(row(MINE).getByRole('button', { name: 'Resume GG-1300' })).toBeVisible();
  await expect(primaryOf(MINE)).toHaveText('Review Comments');
  await expect(primaryOf(MINE)).toHaveAttribute('title', /have GG-1300's Claude session answer the comments/);
  await primaryOf(MINE).click();

  await expect(tab('Workspace')).toHaveAttribute('aria-current', 'page');
  await expect(space('GG-1300')).toHaveAttribute('aria-current', 'true');
  await expect.poll(lines).toEqual([expect.stringMatching(`^Please look at any unresolved.* on ${prUrl(3999)},`)]);
  await expect(space('GG-1300')).toContainText('Done');
  await expect(spaces()).toHaveCount(1);
});

test('Review on a PR someone asked the owner to review goes into the same Space, and opens none', async () => {
  await tab('Intake').click();
  await select(ASKED);
  await expect(row(ASKED)).toHaveAttribute('data-nested', 'true');
  await row(ASKED).getByRole('button', { name: 'More actions' }).click();
  const menu = page.getByRole('menu', { name: 'More actions' });
  await expect(menu.getByRole('menuitem', { name: /^Review with/ })).toHaveCount(0);
  await menu.getByRole('menuitem', { name: /^Review in GG-1300's Session/ }).click();

  await expect(tab('Workspace')).toHaveAttribute('aria-current', 'page');
  await expect.poll(() => lines().at(-1)).toMatch(new RegExp(`^Review ${prUrl(4001)}: read its description`));
  await expect(space('GG-1300')).toContainText('Done');
  await expect(spaces()).toHaveCount(1);
});
