// A PR's Claude actions go into its ticket's iTerm session, typed in once Claude's turn is over. End to end in
// background mode with a throwaway profile: SAGELIGHT_FAKE_ITERM stands in for iTerm (no real iTerm or osascript), so
// Start with iTerm runs its launch script in a background shell, where a fake `claude` (fake-claude.ts) fires the hooks
// Sagelight hands it and logs each line it reads. The sandbox fake `gh` serves the owner's PR and the comment waiting.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fakeClaude, loggedBy } from './fake-claude';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const TICKET = 'Grade chosen when re-importing a synced Clever class is reverted';
const MINE = 'Lock the grade for synced Clever imports';
const PR_URL = 'https://github.com/acme/app/pull/3999';
/** The tab the fake iTerm opens first. */
const SESSION = 'fake-iterm-1';

let scratch: string;
let userData: string;
let folder: string;
let claudeLog: string;
let itermLog: string;
let app: ElectronApplication;
let page: Page;

const row = (title: string) => page.getByRole('listitem', { name: title });
const select = (title: string) => row(title).click({ position: { x: 12, y: 10 } });
const primaryOf = (title: string) =>
  row(title).getByRole('group', { name: 'Primary action' }).getByRole('button').first();
const lines = () => loggedBy(claudeLog).flatMap((entry) => (entry.line === undefined ? [] : [entry.line]));
/** The launch's hook events, read through the link named for its iTerm session. */
const events = () => join(userData, 'launches', `${SESSION}.jsonl`);
const hookEvents = () =>
  existsSync(events())
    ? readFileSync(events(), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => (JSON.parse(line) as { hook_event_name: string }).hook_event_name)
    : [];
/** Each osascript call the fake iTerm answered: its script and arguments. */
const scripts = () =>
  existsSync(itermLog)
    ? readFileSync(itermLog, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { file: string; args: string[] })
        .filter((call) => call.file === 'osascript')
        .map((call) => call.args.slice(1))
    : [];
const typed = () => scripts().filter(([script]) => script?.includes('write text theText newline false'));

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'sagelight-iterm-send-e2e-')));
  userData = join(scratch, 'profile');
  folder = join(scratch, 'app');
  const bin = join(scratch, 'bin');
  for (const dir of [userData, folder, bin]) mkdirSync(dir, { recursive: true });
  claudeLog = join(scratch, 'claude.jsonl');
  itermLog = join(scratch, 'iterm.jsonl');
  writeFileSync(join(bin, 'claude'), fakeClaude(claudeLog), { mode: 0o755 });
  seedIntake(join(userData, 'sagelight.db'), [
    item('jira', 'GG-1300', TICKET, 'GG', { status: 'In Progress', issueType: 'Bug' }),
  ]);
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({
      settings: {
        setupDone: true,
        autoRefresh: { free: null, claude: null },
        workspaceMap: { GG: folder, 'acme/app': folder },
        terminalApp: 'iterm',
      },
    }),
  );
  const search = join(scratch, 'search.json');
  writeFileSync(
    search,
    JSON.stringify({
      data: {
        reviewRequested: { nodes: [] },
        authored: {
          nodes: [
            {
              number: 3999,
              title: MINE,
              url: PR_URL,
              createdAt: '2026-12-20T10:00:00Z',
              updatedAt: '2026-12-22T10:00:00Z',
              body: 'Invented for the e2e run.',
              state: 'OPEN',
              isDraft: false,
              reviewDecision: 'APPROVED',
              mergeStateStatus: 'CLEAN',
              baseRefName: 'main',
              headRefName: 'bugfix/GG-1300_LockGradeForSyncedCleverImport',
              repository: {
                nameWithOwner: 'acme/app',
                squashMergeAllowed: true,
                mergeCommitAllowed: true,
                rebaseMergeAllowed: false,
              },
              author: { login: 'owner-invented' },
              comments: { totalCount: 1 },
              commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] },
              latestOpinionatedReviews: {
                nodes: [{ state: 'APPROVED', submittedAt: '2026-12-22T09:00:00Z', author: { login: 'alex-invented' } }],
              },
            },
          ],
        },
        assigned: { nodes: [] },
      },
    }),
  );
  // An unresolved bot thread on the owner's PR, so it leads with Review Comments.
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
      SAGELIGHT_FAKE_ITERM: itermLog,
    },
  });
  page = await app.firstWindow();
  await row(TICKET).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('Start with iTerm opens a tab whose Claude reports its turns through Sagelight’s hooks', async () => {
  await select(TICKET);
  await row(TICKET).getByRole('button', { name: 'More actions' }).click();
  await page
    .getByRole('menu', { name: 'More actions' })
    .getByRole('menuitem', { name: /^Start with iTerm/ })
    .click();
  await row(TICKET).getByRole('group', { name: 'Confirm the folder' }).getByRole('button', { name: 'Yes' }).click();

  await expect(row(TICKET).getByRole('status')).toHaveText(`Opened GG-1300 in iTerm, in ${folder}.`);
  await expect
    .poll(() => loggedBy(claudeLog).at(0)?.argv?.slice(0, 2))
    .toEqual(['--name', 'Sagelight IDE: In Progress: GG-1300']);
  // Its Claude is at its prompt: the hooks wrote to the launch's events file, which the session's id links to.
  await expect.poll(hookEvents).toEqual(['SessionStart']);
});

test('Review Comments on the ticket’s PR types the message into that tab, with Enter, once Claude’s turn is over', async () => {
  await page.evaluate(() => window.sagelight.intake.refreshSource('github'));
  await select(MINE);
  await expect(row(MINE).getByRole('button', { name: 'Resume GG-1300' })).toBeVisible();
  await expect(primaryOf(MINE)).toHaveText('Review Comments');
  await primaryOf(MINE).click();

  await expect(row(MINE).getByRole('status')).toHaveText('Sent Review Comments to GG-1300 in iTerm.');
  await expect.poll(lines).toEqual([expect.stringMatching(`^Please look at any unresolved.* on ${PR_URL},`)]);
  await expect.poll(hookEvents).toEqual(['SessionStart', 'UserPromptSubmit', 'Stop']);
  expect(typed()).toEqual([[expect.any(String), SESSION, lines()[0], '150']]);
  // Typed in, so nothing was copied for the owner to paste.
  expect(existsSync(join(scratch, 'clipboard.json'))).toBe(false);
});

test('while Claude works, it sends nothing and says Claude is busy; once Claude stops, it sends', async () => {
  // Claude takes a prompt the owner typed in the tab.
  appendFileSync(events(), `${JSON.stringify({ hook_event_name: 'UserPromptSubmit' })}\n`);
  await primaryOf(MINE).click();

  await expect(row(MINE).getByRole('alert')).toContainText(
    "Claude in GG-1300 is busy, so nothing was sent. Try again once it's done.",
  );
  expect(typed()).toHaveLength(1);
  expect(lines()).toHaveLength(1);

  appendFileSync(events(), `${JSON.stringify({ hook_event_name: 'Stop' })}\n`);
  await primaryOf(MINE).click();
  await expect(row(MINE).getByRole('status')).toHaveText('Sent Review Comments to GG-1300 in iTerm.');
  await expect.poll(lines).toHaveLength(2);
  expect(typed()).toHaveLength(2);
});
