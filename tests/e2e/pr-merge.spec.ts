// Merging and closing a PR and reading its approvers, end to end in background mode with a throwaway profile. The sandbox fake
// `gh` from playwright.config.ts serves the invented fixture and logs every call; no call ever reaches GitHub.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seedSetUpProfile } from './seed';

const root = join(import.meta.dirname, '..', '..');
const fixture = join(root, 'src', 'main', 'infra', 'github', 'fixtures', 'search.json');
let scratch: string;
let ghLog: string;
let clipboardFile: string;
let app: ElectronApplication;
let page: Page;

/** Every gh call so far, one argv per line. */
const ghCalls = (): string[] => (existsSync(ghLog) ? readFileSync(ghLog, 'utf8').trim().split('\n') : []);
/** What the app last copied, from the file that stands in for the clipboard. */
const copied = (): unknown => (existsSync(clipboardFile) ? JSON.parse(readFileSync(clipboardFile, 'utf8')) : null);
const merges = (): string[] => ghCalls().filter((call) => call.startsWith('pr merge'));
const closes = (): string[] => ghCalls().filter((call) => call.startsWith('pr close'));
/** True once a GitHub refresh ran after `call`. */
const refreshedAfter = (call: string): boolean => {
  const calls = ghCalls();
  return calls.slice(calls.indexOf(call) + 1).some((later) => later.startsWith('api graphql'));
};

const row = (title: string) => page.getByRole('listitem', { name: title });
/** Selects a row by clicking its rank, clear of the title (which toggles details). */
const select = (title: string) => row(title).click({ position: { x: 12, y: 10 } });

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-merge-e2e-'));
  seedSetUpProfile(join(scratch, 'profile'), { ignoredReviewers: ['wott-pr-approver'] });
  ghLog = join(scratch, 'gh.log');
  clipboardFile = join(scratch, 'clipboard.json');
  app = await electron.launch({
    args: [root],
    env: {
      ...process.env,
      SAGELIGHT_USER_DATA: join(scratch, 'profile'),
      SAGELIGHT_CLAUDE: 'off',
      SAGELIGHT_FAKE_GH_FIXTURE: fixture,
      SAGELIGHT_FAKE_GH_LOG: ghLog,
      SAGELIGHT_FAKE_CLIPBOARD: clipboardFile,
    },
  });
  page = await app.firstWindow();
  await page.evaluate(() => window.sagelight.intake.refresh());
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('an approved PR names its approvers, and its expanded row lists them', async () => {
  const pr = row('Cache feature flags per request');

  await expect(pr).toContainText('alex-invented, robin-invented');
  await pr.getByRole('button', { name: 'Cache feature flags per request' }).click();
  await expect(pr).toContainText('Approved by alex-invented, robin-invented');
});

/** A row's primary button, and the + joined to it. */
test('a green light marks the PRs you wrote or are asked to review, and no issue', async () => {
  const light = (title: string) => row(title).getByRole('img', { name: "You're working on this" });
  await expect(light('Cache feature flags per request')).toBeVisible();
  await expect(light('Add retry budget to the invoice exporter')).toBeVisible();
  await expect(light('Exporter drops rows with unicode names')).toHaveCount(0);
});

const primaryOf = (name: string) =>
  row(name).getByRole('group', { name: 'Primary action' }).getByRole('button').first();
const plusOf = (name: string) => row(name).getByRole('button', { name: 'More actions' });

test('Merge leads the PR row; the + offers the other method, Copy Review Request Message and Close; Confirm runs gh pr merge <url> --squash, then refreshes GitHub', async () => {
  const pr = row('Cache feature flags per request');
  await select('Cache feature flags per request');
  await expect(primaryOf('Cache feature flags per request')).toHaveText('Merge');

  await plusOf('Cache feature flags per request').click();
  await expect(page.getByRole('menu', { name: 'More actions' }).getByRole('menuitem')).toHaveText([
    /^Rebase and merge/,
    /^Copy Review Request Message/,
    /^Close without merging/,
  ]);
  await page.keyboard.press('Escape');

  await primaryOf('Cache feature flags per request').click();
  const confirm = pr.getByRole('group', { name: 'Confirm merge' });
  await expect(confirm).toContainText('Squash and merge acme/web#88 into main?');
  expect(merges()).toEqual([]);

  await confirm.getByRole('button', { name: 'Confirm' }).click();

  await expect(pr.getByRole('status')).toHaveText('Merged acme/web#88.');
  expect(merges()).toEqual(['pr merge https://github.com/acme/web/pull/88 --squash']);
  await expect.poll(() => refreshedAfter(merges()[0]!)).toBe(true);
});

test('a blocked PR shows Merge disabled, says why on hover, and neither a click nor m merges it', async () => {
  const blocked = row('Add retry budget to the invoice exporter');
  await select('Add retry budget to the invoice exporter');
  const merge = primaryOf('Add retry budget to the invoice exporter');
  await expect(merge).toHaveText('Merge');
  await expect(merge).toHaveAttribute('aria-disabled', 'true');

  await merge.hover();
  await expect(page.getByRole('tooltip')).toHaveText("Can't merge: Blocked: needs approval or required checks");
  // Merge sits at the right edge: the card stays whole inside the window, not cut by the list.
  const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getSize());
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(900, 700));
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(900);
  await page.mouse.move(0, 0);
  await merge.hover();
  const card = (await page.getByRole('tooltip').boundingBox())!;
  const visible = await page.getByRole('tooltip').evaluate((el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    const x = (left + right) / 2;
    const y = (top + bottom) / 2;
    return [document.elementFromPoint(right - 2, y), document.elementFromPoint(x, y)].every((hit) => el.contains(hit));
  });
  expect(card.x).toBeGreaterThanOrEqual(0);
  expect(card.x + card.width).toBeLessThanOrEqual(900);
  expect(visible).toBe(true);
  await app.evaluate(
    ({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0]!.setSize(width!, height!),
    size,
  );
  await merge.click({ force: true });
  await page.keyboard.press('m');

  await expect(blocked.getByRole('group', { name: 'Confirm merge' })).toHaveCount(0);
  expect(merges().filter((call) => call.includes('/pull/412'))).toEqual([]);
});

test('Close without merging, from the + on the owner’s draft, runs gh pr close <url> and nothing more, then refreshes GitHub', async () => {
  const draft = row('WIP: split the settings page');
  await select('WIP: split the settings page');
  await expect(primaryOf('WIP: split the settings page')).toHaveText('Mark Ready for Review');
  await plusOf('WIP: split the settings page').click();
  await expect(page.getByRole('menu', { name: 'More actions' }).getByRole('menuitem')).toHaveText([
    /^Copy Review Request Message/,
    /^Close without merging/,
  ]);
  await page.getByRole('menuitem', { name: /Close without merging/ }).click();

  const confirm = draft.getByRole('group', { name: 'Confirm close' });
  await expect(confirm).toContainText('Close acme/web#91 without merging?');
  expect(closes()).toEqual([]);

  await expect(confirm.getByRole('button')).toHaveText(['Close PR', 'Close PR with Comment', 'Cancel']);
  await confirm.getByRole('button', { name: 'Close PR', exact: true }).click();

  await expect(draft.getByRole('status')).toHaveText('Closed acme/web#91 without merging.');
  expect(closes()).toEqual(['pr close https://github.com/acme/web/pull/91']);
  await expect.poll(() => refreshedAfter(closes()[0]!)).toBe(true);
});

test('Close PR with Comment asks for the comment, then runs gh pr close <url> --comment with it', async () => {
  const draft = row('WIP: split the settings page');
  await select('WIP: split the settings page');
  await plusOf('WIP: split the settings page').click();
  await page.getByRole('menuitem', { name: /Close without merging/ }).click();
  const confirm = draft.getByRole('group', { name: 'Confirm close' });
  await confirm.getByRole('button', { name: 'Close PR with Comment' }).click();

  const comment = confirm.getByRole('textbox', { name: 'Closing comment' });
  await expect(comment).toBeFocused();
  const send = confirm.getByRole('button', { name: 'Close PR with Comment' });
  await expect(send).toBeDisabled();
  await expect(confirm.getByRole('button', { name: 'Close PR', exact: true })).toHaveCount(0);
  await comment.fill('Superseded by acme/web#95.');
  await send.click();

  await expect(draft.getByRole('status')).toHaveText('Closed acme/web#91 with your comment.');
  expect(closes().at(-1)).toBe('pr close https://github.com/acme/web/pull/91 --comment Superseded by acme/web#95.');
});

test('someone else’s PR offers Review and Copy Review Request Message but no close, and main refuses a close asked for anyway', async () => {
  await select('Add retry budget to the invoice exporter');
  await plusOf('Add retry budget to the invoice exporter').click();
  await expect(page.getByRole('menu', { name: 'More actions' }).getByRole('menuitem')).toHaveText([
    /^Review with iTerm/,
    /^Review with Herdr/,
    /^Review with Workspace/,
    /^Copy Review Request Message/,
  ]);
  await page.keyboard.press('Escape');

  const before = closes().length;
  const refused = await page.evaluate(() =>
    window.sagelight.pullRequests.close({ itemId: 'github-pr:acme/billing#412' as never }).then(
      () => null,
      (error: Error) => error.message,
    ),
  );
  expect(refused).toContain('acme/billing#412 is not your PR');
  expect(closes()).toHaveLength(before);
});

test('Copy Review Request Message copies the PR title linked to the PR, and says where to paste it', async () => {
  const title = 'Add retry budget to the invoice exporter';
  const copy = async () => {
    await select(title);
    await plusOf(title).click();
    await page.getByRole('menuitem', { name: /^Copy Review Request Message/ }).click();
  };

  await page.evaluate(() => window.sagelight.settings.update({ reviewChannel: '' }));
  await copy();
  await expect(row(title).getByRole('status')).toHaveText(
    'Copied a review request for acme/billing#412. Paste it in Slack.',
  );
  expect(copied()).toEqual({
    html: `<a href="https://github.com/acme/billing/pull/412">${title}</a>`,
    text: `${title} https://github.com/acme/billing/pull/412`,
  });

  await page.evaluate(() => window.sagelight.settings.update({ reviewChannel: 'pr-requests' }));
  await copy();
  await expect(row(title).getByRole('status')).toHaveText(
    'Copied a review request for acme/billing#412. Paste it in #pr-requests.',
  );
  await page.evaluate(() => window.sagelight.settings.update({ reviewChannel: '' }));
});

test('ignoring every approver in Settings re-reads GitHub, and the PR is blocked from merge until a person approves', async () => {
  const nav = page.getByRole('navigation', { name: 'Primary' });
  const graphqlCalls = () => ghCalls().filter((call) => call.startsWith('api graphql')).length;
  await nav.getByRole('button', { name: 'Settings' }).click();
  const ignored = page.getByRole('region', { name: 'GitHub' }).getByRole('textbox', { name: 'Ignore reviews from' });
  await expect(ignored).toHaveValue('wott-pr-approver');
  const before = graphqlCalls();

  await ignored.fill('wott-pr-approver, @alex-invented, robin-invented');
  await ignored.press('Enter');

  await expect(ignored).toHaveValue('wott-pr-approver, alex-invented, robin-invented');
  expect((await page.evaluate(() => window.sagelight.settings.get())).ignoredReviewers).toEqual([
    'wott-pr-approver',
    'alex-invented',
    'robin-invented',
  ]);
  await expect.poll(graphqlCalls).toBeGreaterThan(before);

  await nav.getByRole('button', { name: 'Intake' }).click();
  const pr = row('Cache feature flags per request');
  await expect(pr.getByTitle(/^Approved by/)).toHaveCount(0);
  await select('Cache feature flags per request');
  await primaryOf('Cache feature flags per request').hover();
  await expect(page.getByRole('tooltip')).toHaveText(
    "Can't merge: Needs an approval from someone other than alex-invented, robin-invented",
  );
  await page.mouse.move(0, 0);

  // A free refresh keeps each row's rationale; the next ranking writes it from the approvers that count.
  await page.evaluate(() => window.sagelight.intake.refresh());
  await expect(pr).not.toContainText('alex-invented');
  await expect(pr).toContainText('Your open PR');
});

test('Mark Ready for Review on the owner’s draft asks, marks it ready, and copies a review request message', async () => {
  await page.evaluate(() => window.sagelight.settings.update({ reviewChannel: 'pr-requests' }));
  const draft = row('WIP: split the settings page');
  await select('WIP: split the settings page');
  await primaryOf('WIP: split the settings page').click();

  const confirm = draft.getByRole('group', { name: 'Confirm mark ready' });
  await expect(confirm).toContainText('Mark acme/web#91 ready for review and copy a review request message?');
  expect(ghCalls().filter((call) => call.startsWith('pr ready'))).toEqual([]);

  await confirm.getByRole('button', { name: 'Confirm' }).click();

  await expect(draft.getByRole('status')).toHaveText(
    'Marked acme/web#91 ready and copied a review request message. Paste it in #pr-requests.',
  );
  expect(copied()).toEqual({
    html: '<a href="https://github.com/acme/web/pull/91">WIP: split the settings page</a>',
    text: 'WIP: split the settings page https://github.com/acme/web/pull/91',
  });
  expect(ghCalls().filter((call) => call.startsWith('pr ready'))).toEqual([
    'pr ready https://github.com/acme/web/pull/91',
  ]);
});
