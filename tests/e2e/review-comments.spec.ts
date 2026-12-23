// Review Comments, end to end in background mode with a throwaway profile. The sandbox fake `gh` serves the owner's
// PRs and, for the comments query, the comments waiting on them; nothing reaches GitHub. Jira tickets are seeded, Claude
// is off (so the repo pick falls back to the saved folder), and a fake `claude` (fake-claude.ts) runs in the Workspace,
// fires the hooks Sagelight hands it, and logs its argv and every line it reads. Copies land in a file.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fakeClaude, loggedBy } from './fake-claude';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const TICKET = 'Fix the login timeout on the parent portal';
const OTHER = 'Show the order total on the receipt';
const NESTED = 'Retry the token refresh';
const LONE = 'Tidy the receipt footer';
const IN_HERDR = 'Add the order total to the receipt';

/** The owner's words, with the PR's link in place of <PR LINK>. */
const message = (number: number) =>
  `Please look at any unresolved/unanswered/unresponded comment on https://github.com/acme/web/pull/${number}, and for each make a judgement. If you're unsure, stop and ask me. Either respond with an affirmation we'll implement the change (and do so + push) (with a thumbs-up emoji if the commenter is a bot), or a rejection as to why we're not going to do it (with a thumbs-down emoji if the commenter is a bot). For a bot or GitHub Actions comment that has nothing to answer, add a thumbs-up reaction without replying, so it reads as responded-to.`;

/** One of the owner's open PRs in acme/web, approved and clean. */
const prNode = (number: number, title: string, branch: string) => ({
  number,
  title,
  url: `https://github.com/acme/web/pull/${number}`,
  createdAt: '2026-12-20T10:00:00Z',
  updatedAt: '2026-12-22T10:00:00Z',
  body: 'Invented for the e2e run.',
  state: 'OPEN',
  isDraft: false,
  reviewDecision: 'APPROVED',
  mergeStateStatus: 'CLEAN',
  baseRefName: 'main',
  headRefName: branch,
  repository: {
    nameWithOwner: 'acme/web',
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
});

const said = (login: string, createdAt = '2026-12-22T09:30:00Z') => ({
  author: { login },
  createdAt,
  reactions: { nodes: [] },
});
const thread = (isResolved: boolean, login: string) => ({ isResolved, comments: { nodes: [said(login)] } });
const comments = ({ conversation = [], threads = [] }: { conversation?: object[]; threads?: object[] }) => ({
  pullRequest: {
    author: { login: 'owner-invented' },
    comments: { nodes: conversation },
    reviews: { nodes: [] },
    reviewThreads: { nodes: threads },
  },
});

let scratch: string;
let userData: string;
let claudeLog: string;
let herdrLs: string;
let clipboardFile: string;
let app: ElectronApplication;
let page: Page;

const row = (title: string) => page.getByRole('listitem', { name: title });
const select = (title: string) => row(title).click({ position: { x: 12, y: 10 } });
const primaryOf = (title: string) =>
  row(title).getByRole('group', { name: 'Primary action' }).getByRole('button').first();
const tab = (name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true });
const spaces = () => page.getByRole('list', { name: 'Spaces' }).getByRole('listitem');
const space = (name: string) => spaces().filter({ hasText: name });
const terminal = (name: string) => page.getByRole('region', { name: `Terminal ${name}` });

const logged = () => loggedBy(claudeLog);

/** Each `herdr-app do` call, recorded in background mode: the command and its JSON argument. */
const herdrCalls = () => {
  const file = join(userData, 'desktop-calls.jsonl');
  const calls = existsSync(file)
    ? readFileSync(file, 'utf8')
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line) as { type: string; file?: string; args?: string[] })
    : [];
  return calls
    .filter((call) => call.file === 'herdr-app' && call.args?.[0] === 'do')
    .map((call) => [call.args?.[1], JSON.parse(call.args?.[2] ?? 'null') as unknown]);
};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'sagelight-review-comments-e2e-')));
  userData = join(scratch, 'profile');
  const platform = join(scratch, 'platform');
  const web = join(scratch, 'web');
  const bin = join(scratch, 'bin');
  for (const dir of [userData, platform, web, bin]) mkdirSync(dir);
  claudeLog = join(scratch, 'claude.jsonl');
  herdrLs = join(scratch, 'herdr-ls.json');
  clipboardFile = join(scratch, 'clipboard.json');
  writeFileSync(join(bin, 'claude'), fakeClaude(claudeLog), { mode: 0o755 });
  seedIntake(join(userData, 'sagelight.db'), [
    item('jira', 'PLAT-482', TICKET, 'PLAT'),
    item('jira', 'PLAT-500', OTHER, 'PLAT'),
  ]);
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({
      settings: {
        setupDone: true,
        autoRefresh: { free: null, claude: null },
        workspaceMap: { PLAT: platform, 'acme/web': web },
        terminalApp: 'native',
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
            prNode(120, NESTED, 'PLAT-482-retry'),
            prNode(121, LONE, 'tidy-footer'),
            prNode(122, IN_HERDR, 'PLAT-500-total'),
          ],
        },
        assigned: { nodes: [] },
      },
    }),
  );
  // In the order the owner's PRs were asked about: each has one comment waiting on the owner, from a bot.
  const answers = join(scratch, 'comments.json');
  writeFileSync(
    answers,
    JSON.stringify({
      data: {
        pr0: comments({ threads: [thread(false, 'coderabbitai'), thread(true, 'copilot-pull-request-reviewer')] }),
        pr1: comments({ conversation: [said('github-actions')] }),
        pr2: comments({ threads: [thread(false, 'copilot-pull-request-reviewer')] }),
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
      SAGELIGHT_FAKE_HERDR_LS: herdrLs,
      SAGELIGHT_FAKE_CLIPBOARD: clipboardFile,
    },
  });
  page = await app.firstWindow();
  await row(TICKET).waitFor();
  await page.evaluate(() => window.sagelight.intake.refreshSource('github'));
  await row(NESTED).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('the owner’s PR with an unresolved bot comment leads with Review Comments, and its Merge moves under the +', async () => {
  await select(NESTED);
  await expect(row(NESTED)).toHaveAttribute('data-nested', 'true');
  await expect(row(NESTED)).toContainText('1 unanswered');
  await expect(primaryOf(NESTED)).toHaveText('Review Comments');

  await row(NESTED).getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByRole('menu', { name: 'More actions' }).getByRole('menuitem')).toHaveText([
    /^Squash and merge/,
    /^Create a merge commit/,
    /^Copy Review Request Message/,
    /^Close without merging/,
  ]);
  await page.keyboard.press('Escape');
});

test('with no Claude session open, Review Comments opens one for the PR carrying the message', async () => {
  await select(LONE);
  await expect(primaryOf(LONE)).toHaveText('Review Comments');
  await primaryOf(LONE).click();
  await row(LONE).getByRole('group', { name: 'Confirm the folder' }).getByRole('button', { name: 'Yes' }).click();

  await expect(tab('Workspace')).toHaveAttribute('aria-current', 'page');
  await expect(space('Review Comments: acme/web#121')).toHaveAttribute('aria-current', 'true');
  await expect(terminal('Claude')).toContainText('fake-claude started');
  await expect
    .poll(() => logged().at(-1)?.argv?.slice(-4))
    .toEqual(['--name', 'Sagelight IDE: Review Comments: acme/web#121', '--', message(121)]);
});

test('with the parent ticket’s Claude session open, Review Comments sends the message there as a new prompt', async () => {
  await tab('Intake').click();
  await select(TICKET);
  await row(TICKET).getByRole('button', { name: 'Start' }).click();
  await row(TICKET).getByRole('group', { name: 'Confirm the folder' }).getByRole('button', { name: 'Yes' }).click();
  await expect(space('PLAT-482')).toContainText('Idle');
  const opened = await spaces().count();

  await tab('Intake').click();
  await select(NESTED);
  await expect(row(NESTED).getByRole('button', { name: 'Resume PLAT-482' })).toBeVisible();
  await expect(primaryOf(NESTED)).toHaveText('Review Comments');
  await primaryOf(NESTED).click();

  await expect(tab('Workspace')).toHaveAttribute('aria-current', 'page');
  await expect(space('PLAT-482')).toHaveAttribute('aria-current', 'true');
  await expect(terminal('Claude')).toContainText('you said Please look at any unresolved');
  await expect.poll(() => logged().at(-1)).toEqual({ line: message(120) });
  await expect(space('PLAT-482')).toContainText('Done');
  // Sent into the open session: no new Space.
  await expect(spaces()).toHaveCount(opened);
});

test('with the parent ticket’s session in Herdr, Review Comments switches to it with the message on the clipboard', async () => {
  await page.evaluate(() => window.sagelight.settings.update({ terminalApp: 'herdr' }));
  writeFileSync(
    herdrLs,
    JSON.stringify({
      spaces: [{ id: 'sp-500', name: 'PLAT-500', tabs: [{ terminals: [{ terminal: 't5', app: 'claude-code' }] }] }],
    }),
  );
  await tab('Intake').click();
  // Intake asks the worker app again whenever its window comes back to the front.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await select(IN_HERDR);
  await expect(row(IN_HERDR).getByRole('button', { name: 'Resume PLAT-500' })).toBeVisible();
  await expect(primaryOf(IN_HERDR)).toHaveAttribute('title', /have PLAT-500's Claude session answer the comments/);
  await primaryOf(IN_HERDR).click();

  await expect(row(IN_HERDR).getByRole('status')).toHaveText(
    'Switched to PLAT-500 and copied the message. Paste the message into Claude in Herdr.',
  );
  expect(JSON.parse(readFileSync(clipboardFile, 'utf8'))).toMatchObject({ text: message(122) });
  // Switched to the ticket's Space, and opened none.
  expect(herdrCalls()).toContainEqual(['space.select', { id: 'sp-500' }]);
  expect(herdrCalls().map(([command]) => command)).not.toContain('space.new');
  await expect(row(IN_HERDR).getByRole('group', { name: 'Confirm the folder' })).toHaveCount(0);
});
