// Intake end to end, in background mode with a throwaway profile. Offline and free on any machine:
// the sandbox fake `gh` (playwright.config.ts) serves the invented GitHub fixture, and SAGELIGHT_CLAUDE=off keeps
// Claude Code out, so Jira and Slack fail fast and ranking falls back to the heuristic.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SLACK_SHOWN, type IntakeSnapshot, type ItemId } from '@shared/domain';
import { seedSetUpProfile } from './seed';

const root = join(import.meta.dirname, '..', '..');
const fixture = join(root, 'src', 'main', 'infra', 'github', 'fixtures', 'search.json');
const REASON = 'e2e: invented reason';
let scratch: string;
let userData: string;
let app: ElectronApplication;
let page: Page;

async function launch(): Promise<void> {
  app = await electron.launch({
    args: [root],
    env: { ...process.env, SAGELIGHT_USER_DATA: userData, SAGELIGHT_CLAUDE: 'off', SAGELIGHT_FAKE_GH_FIXTURE: fixture },
  });
  page = await app.firstWindow();
}

const snapshot = (): Promise<IntakeSnapshot> => page.evaluate(() => window.sagelight.intake.getSnapshot());
const activeIds = (s: IntakeSnapshot): ItemId[] =>
  s.entries.filter((e) => e.visibility.state === 'active').map((e) => e.item.id);

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-intake-e2e-'));
  userData = join(scratch, 'profile');
  seedSetUpProfile(userData);
  await launch();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('refresh reports GitHub ok and Jira as an error, Slack as an error or skipped while off, and the app stays up', async () => {
  await page.evaluate(() => window.sagelight.intake.refresh());
  const s = await snapshot();

  expect(s.sources.github).toMatchObject({ state: 'ok' });
  expect(s.sources.jira).toMatchObject({ state: 'error' });
  expect(s.sources.slack).toMatchObject({ state: SLACK_SHOWN ? 'error' : 'idle' });
  expect(s).toMatchObject({ refreshing: false, rankedBy: 'heuristic' });
  expect(s.rankingNotice).toContain('Claude ranking failed');
  expect(s.entries.map((e) => e.item.externalId).sort()).toEqual([
    'acme/billing#412',
    'acme/billing#7',
    'acme/web#88',
    'acme/web#91',
  ]);
  expect(s.entries.map((e) => e.ranking.rank)).toEqual(s.entries.map((_, i) => i + 1));
  await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
});

test('a bump reorders Intake and writes a feedback row', async () => {
  const second = activeIds(await snapshot())[1]!;

  await page.evaluate(
    ({ itemId, reason }) => window.sagelight.feedback.bump({ itemId, direction: 'up', reason, toEdge: false }),
    { itemId: second, reason: REASON },
  );

  const s = await snapshot();
  expect(activeIds(s)[0]).toBe(second);
  expect(s.entries[0]?.ranking.rank).toBe(1);
  expect(s.entries[0]?.feedback).toEqual([expect.objectContaining({ direction: 'up', reason: REASON })]);

  const db = new Database(join(userData, 'sagelight.db'), { readonly: true });
  try {
    expect(db.prepare('SELECT item_id, direction, reason, active FROM feedback').all()).toEqual([
      { item_id: second, direction: 'up', reason: REASON, active: 1 },
    ]);
  } finally {
    db.close();
  }
});

test('park hides an item and restore brings it back', async () => {
  const first = activeIds(await snapshot())[0]!;

  await page.evaluate((itemId) => window.sagelight.itemState.park(itemId, null), first);
  const parked = await snapshot();
  expect(activeIds(parked)).not.toContain(first);
  expect(parked.entries.find((e) => e.item.id === first)?.visibility.state).toBe('parked');

  await page.evaluate((itemId) => window.sagelight.itemState.restore(itemId), first);
  expect(activeIds(await snapshot())[0]).toBe(first);
});

test('openExternal records a desktop call instead of opening the browser', async () => {
  const { item } = (await snapshot()).entries[0]!;

  await page.evaluate((itemId) => window.sagelight.intake.openExternal(itemId), item.id);

  const calls = readFileSync(join(userData, 'desktop-calls.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as unknown);
  expect(calls).toContainEqual({ type: 'openExternal', url: item.url });
});

test('after a relaunch the last snapshot loads from SQLite before any refresh', async () => {
  // No auto-refresh on the next launch, so nothing can refresh before we look.
  await page.evaluate(() => window.sagelight.settings.update({ autoRefresh: { free: null, claude: null } }));
  const before = await snapshot();
  await app.close();

  await launch();

  const after = await snapshot();
  expect(after).toEqual(before);
  expect(after.entries.flatMap((e) => e.feedback)).toEqual([expect.objectContaining({ reason: REASON })]);
  expect(await page.evaluate(() => window.sagelight.settings.get())).toMatchObject({
    autoRefresh: { free: null, claude: null },
  });
});

test('a failed source explains why on hover', async () => {
  await page.evaluate(() => window.sagelight.intake.refresh());
  const jira = (await snapshot()).sources.jira;
  if (jira.state !== 'error') throw new Error(`Jira should have failed, but is ${jira.state}`);
  const chip = page.getByRole('list', { name: 'Sources' }).getByRole('button', { name: /Jira/ });
  const card = page.getByRole('tooltip');

  await chip.hover();
  await expect(card).toContainText('Jira failed');
  await expect(card).toContainText(jira.message);

  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();

  await page.mouse.move(0, 0);
  await chip.focus();
  await expect(card).toContainText(jira.message);
});

test('clicking a source refreshes that source alone, without re-ranking', async () => {
  await page.evaluate(() => window.sagelight.intake.refresh());
  const before = await snapshot();

  await page.getByRole('list', { name: 'Sources' }).getByRole('button', { name: 'Refresh GitHub only' }).click();

  await expect
    .poll(async () => {
      const now = await snapshot();
      return !now.refreshing && JSON.stringify(now.sources.github) !== JSON.stringify(before.sources.github);
    })
    .toBe(true);
  const after = await snapshot();
  expect(after.sources.jira).toEqual(before.sources.jira);
  expect(after.rankedBy).toBe(before.rankedBy);
});
