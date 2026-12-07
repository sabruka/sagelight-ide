// The terminal window and Start, end to end in background mode with a throwaway profile. Free and offline: Intake is
// seeded into the profile's database, auto-refresh is off, and the sandbox fake `claude` (playwright.config.ts) only
// echoes its arguments, so the owner's pick-up skill never runs.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IntakeItem, ItemKind } from '../../src/shared/domain';
import { openDatabase } from '../../src/main/infra/sqlite/database';

const root = join(import.meta.dirname, '..', '..');
const TICKET = 'Fix the login timeout on the parent portal';
const PR = 'Debounce the search box on the orders page';
const SLACK = 'Can someone look at the flaky checkout test?';
const ALERT = 'High error rate on payments-api';

let scratch: string;
let userData: string;
let work: string;
let app: ElectronApplication;
let page: Page;

const SOURCE: Record<ItemKind, IntakeItem['sourceId']> = {
  jira: 'jira',
  slack: 'slack',
  'github-pr': 'github',
  'github-issue': 'github',
  alert: 'alerts',
};

const item = (kind: ItemKind, externalId: string, title: string, workspaceKey: string | null): IntakeItem =>
  ({
    id: `${kind}:${externalId}`,
    kind,
    sourceId: SOURCE[kind],
    externalId,
    title,
    summary: 'Invented for the e2e run.',
    url: `https://example.test/${externalId}`,
    workspaceKey,
    metadata: {},
    updatedAt: '2026-12-07T09:00:00.000Z',
    fingerprint: externalId,
  }) as IntakeItem;

/** One stored refresh with a ticket, a PR, a Slack message and an alert, ranked in that order. */
function seedIntake(dbFile: string): void {
  const items = [
    item('jira', 'PLAT-482', TICKET, 'PLAT'),
    item('github-pr', 'acme/web#88', PR, 'acme/web'),
    item('slack', 'C1-1765100000.0001', SLACK, null),
    item('alert', 'datadog:4242', ALERT, null),
  ];
  const db = openDatabase(dbFile);
  try {
    const run = db
      .prepare('INSERT INTO refresh_runs (finished_at, ranked_by, ranking_notice, sources) VALUES (?, ?, ?, ?)')
      .run('2026-12-07T09:00:00.000Z', 'heuristic', null, '{}').lastInsertRowid;
    items.forEach((entry, index) => {
      db.prepare('INSERT INTO items (id, data) VALUES (?, ?)').run(entry.id, JSON.stringify(entry));
      db.prepare(
        'INSERT INTO rankings (run_id, item_id, rank, score, horizon, rationale) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(run, entry.id, index + 1, 90 - index, 'short', 'Invented rationale.');
    });
  } finally {
    db.close();
  }
}

const desktopCalls = (): object[] => {
  const file = join(userData, 'desktop-calls.jsonl');
  return existsSync(file)
    ? readFileSync(file, 'utf8')
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line) as object)
    : [];
};
const terminalShows = () =>
  desktopCalls().filter((call) => JSON.stringify(call) === '{"type":"showWindow","title":"Sagelight Terminal"}');

const isTerminalWindow = (candidate: Page) => new URL(candidate.url()).searchParams.get('view') === 'terminal';

/** The terminal window's page, once main has created it. */
async function terminalPage(): Promise<Page> {
  await expect.poll(() => app.windows().some(isTerminalWindow)).toBe(true);
  return app.windows().find(isTerminalWindow)!;
}

const row = (title: string) => page.getByRole('listitem', { name: title });
const terminalButton = () => page.getByRole('banner').getByRole('button', { name: /^Terminal · / });
const sessions = () => page.evaluate(() => window.sagelight.terminals.list());

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-terminal-window-e2e-'));
  userData = join(scratch, 'profile');
  work = join(scratch, 'platform');
  mkdirSync(work);
  mkdirSync(userData);
  seedIntake(join(userData, 'sagelight.db'));
  // No refresh, so the seeded list stays as it is; PLAT tickets open in their own folder, with no folder picker.
  // Sessions are hidden by default, so this spec switches them on.
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({
      settings: { autoRefresh: { free: null, claude: null }, workspaceMap: { PLAT: work }, sessionsEnabled: true },
    }),
  );
  app = await electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });
  page = await app.firstWindow();
  await row(TICKET).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('the main window has no terminal panel, and only the Jira row offers Start and Hand off', async () => {
  await expect(page.getByRole('region', { name: 'Terminal' })).toHaveCount(0);
  await expect(page.locator('[data-terminal]')).toHaveCount(0);

  await expect(row(TICKET).getByRole('button', { name: 'Start' })).toHaveCount(1);
  await expect(row(TICKET).getByRole('button', { name: 'Hand off' })).toHaveCount(1);
  for (const title of [PR, SLACK, ALERT]) {
    await expect(row(title).getByRole('button', { name: 'Start' })).toHaveCount(0);
    await expect(row(title).getByRole('button', { name: 'Hand off' })).toHaveCount(0);
  }

  // Enter on a PR row starts nothing.
  await row(PR).click({ position: { x: 12, y: 10 } });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  expect(await sessions()).toEqual([]);
  expect(app.windows().some(isTerminalWindow)).toBe(false);
});

test('Start on the Jira row opens the terminal window on a new tab that runs the pick-up skill', async () => {
  await row(TICKET).click({ position: { x: 12, y: 10 } });
  await row(TICKET).getByRole('button', { name: 'Start' }).click();

  const terminal = await terminalPage();
  await expect(row(TICKET).getByRole('status')).toContainText('Picking up PLAT-482 in the terminal window.');
  expect(terminalShows()).toHaveLength(1);

  const tab = terminal.locator('[aria-label="Terminal tabs"]').getByRole('button', { name: 'PLAT-482', exact: true });
  await expect(tab).toHaveAttribute('aria-current', 'true');
  // The fake claude prints its argv: the skill and the key arrive as the prompt, after the hook settings and the
  // external-writes block.
  const xterm = terminal.locator('[data-terminal]');
  await expect(xterm).toContainText('fake-claude --settings ');
  await expect(xterm).toContainText('--disallowedTools=Bash(git commit:*),Bash(git push:*)');
  await expect(xterm).toContainText('-- /personal_scripts:pick-up-ticket PLAT-482');
  expect(await sessions()).toEqual([expect.objectContaining({ title: 'PLAT-482', cwd: work, handoff: null })]);
  // The window is up, so the top bar offers nothing.
  await expect(terminalButton()).toHaveCount(0);
});

test('closing the terminal window hides it; the session runs on and Terminal · 1 shows it again', async () => {
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((win) => win.getTitle() === 'Sagelight Terminal')
      ?.close(),
  );

  await expect(terminalButton()).toHaveText('Terminal · 1');
  expect(app.windows().some(isTerminalWindow)).toBe(true);
  expect(await sessions()).toEqual([expect.objectContaining({ title: 'PLAT-482', status: { state: 'working' } })]);

  await terminalButton().click();

  await expect(terminalButton()).toHaveCount(0);
  expect(terminalShows()).toHaveLength(2);
});

test('the terminal window follows a theme picked in the main window', async () => {
  const terminal = await terminalPage();
  const nav = page.getByRole('navigation', { name: 'Primary' });

  await nav.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Future', exact: false }).click();

  await expect.poll(() => terminal.evaluate(() => document.documentElement.dataset.theme)).toBe('future');
  await nav.getByRole('button', { name: 'Intake' }).click();
});

test('Hand off, Investigate it, opens in the terminal window too; closing every tab leaves nothing to show', async () => {
  const terminal = await terminalPage();
  await row(TICKET).click({ position: { x: 12, y: 10 } });
  await row(TICKET).getByRole('button', { name: 'Hand off' }).click();
  await page.getByRole('menuitem', { name: /Investigate it/ }).click();

  const tab = terminal
    .locator('[aria-label="Terminal tabs"]')
    .getByRole('button', { name: `Investigate: ${TICKET}`, exact: true });
  await expect(tab).toHaveAttribute('aria-current', 'true');
  await expect(terminal.locator('[data-terminal]').nth(1)).toContainText('and follow it.');
  expect(terminalShows()).toHaveLength(3);

  for (const title of ['PLAT-482', `Investigate: ${TICKET}`]) {
    await terminal.getByRole('button', { name: `Close ${title}` }).click();
  }
  await expect(terminal.getByText('No terminals. Start one with +.')).toBeVisible();
  expect(await sessions()).toEqual([]);

  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((win) => win.getTitle() === 'Sagelight Terminal')
      ?.close(),
  );
  await page.waitForTimeout(300);
  await expect(terminalButton()).toHaveCount(0);
});

test('with sessions switched off, the default, no row offers Start or Hand off and Enter opens nothing', async () => {
  const before = (await sessions()).length;
  await page.evaluate(() => window.sagelight.settings.update({ sessionsEnabled: false }));
  // Intake reads the setting when it opens.
  await page.keyboard.press('ControlOrMeta+2');
  await page.keyboard.press('ControlOrMeta+1');
  await row(TICKET).waitFor();

  await expect(row(TICKET).getByRole('button', { name: 'Start' })).toHaveCount(0);
  await expect(row(TICKET).getByRole('button', { name: 'Hand off' })).toHaveCount(0);
  await expect(page.getByLabel('Keyboard shortcuts')).not.toContainText('Start in Claude');
  await row(TICKET).click({ position: { x: 12, y: 10 } });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  expect(await sessions()).toHaveLength(before);
});
