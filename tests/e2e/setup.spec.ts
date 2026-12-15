// First-run setup on a new profile: each step checks itself live, every step can be skipped, and Done reports what the
// checks find. The sandbox's fake `claude` and `gh` report logged in; its HOME has no ~/git or ~/src, and no Jira.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
let userData: string;
let app: ElectronApplication | undefined;
let page: Page;

async function launch(): Promise<void> {
  app = await electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });
  page = await app.firstWindow();
}

const setup = () => page.getByRole('region', { name: 'Set up Sagelight' });
const footer = () => setup().locator('footer');
const topBar = () => page.getByRole('navigation', { name: 'Primary' });

test.beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'sagelight-e2e-setup-'));
});

test.afterEach(async () => {
  await app?.close();
  app = undefined;
  rmSync(userData, { recursive: true, force: true });
});

test('a new profile walks through setup, skipping what is missing, and Done reports the live checks', async () => {
  await launch();
  await expect(setup()).toBeVisible();
  await expect(topBar()).toHaveCount(0);

  // Claude Code: the fake on PATH is logged in.
  await expect(setup().getByRole('status', { name: 'Claude Code check' })).toContainText(
    'Claude Code 9.9.9, logged in',
  );
  await footer().getByRole('button', { name: 'Next' }).click();

  // GitHub: the fake gh is logged in.
  await expect(setup().getByRole('heading', { name: 'GitHub' })).toBeVisible();
  await expect(setup().getByRole('status', { name: 'GitHub CLI (gh) check' })).toContainText('Logged in (fake)');
  await footer().getByRole('button', { name: 'Next' }).click();

  // Jira: nothing tested, so it can only be skipped.
  await expect(setup().getByRole('heading', { name: 'Jira' })).toBeVisible();
  await expect(setup().getByRole('textbox', { name: 'Jira site' })).toBeVisible();
  await footer().getByRole('button', { name: 'Skip for now' }).click();

  // Your code: the sandbox HOME has no repos.
  await expect(setup().getByRole('status', { name: 'Repo folders check' })).toContainText(
    'No git repos in ~/git, ~/src.',
  );
  await footer().getByRole('button', { name: 'Skip for now' }).click();

  // Start: the built-in Workspace and prompt are preselected.
  await expect(setup().getByRole('radio', { name: 'Workspace' })).toHaveAttribute('aria-checked', 'true');
  await expect(setup().getByRole('textbox', { name: 'Pick-up skill' })).toHaveValue('');
  await footer().getByRole('button', { name: 'Next' }).click();

  const summary = setup().getByRole('list', { name: 'Setup summary' });
  await expect(summary.getByRole('listitem', { name: 'Claude Code' })).toHaveAttribute('data-state', 'set-up');
  await expect(summary.getByRole('listitem', { name: 'GitHub CLI (gh)' })).toHaveAttribute('data-state', 'set-up');
  await expect(summary.getByRole('listitem', { name: 'Jira' })).toHaveAttribute('data-state', 'skipped');
  await expect(summary.getByRole('listitem', { name: 'Repo folders' })).toHaveAttribute('data-state', 'skipped');
  await expect(summary.getByRole('listitem', { name: 'Start' })).toContainText('Workspace');

  await footer().getByRole('button', { name: 'Open Sagelight' }).click();
  await expect(topBar()).toBeVisible();
  expect((await page.evaluate(() => window.sagelight.settings.get())).setupDone).toBe(true);

  // Done is saved: the next launch opens on the app.
  await app?.close();
  await launch();
  await expect(topBar()).toBeVisible();
  await expect(setup()).toHaveCount(0);
});

test('Skip setup opens the app, and Settings → Run setup again shows setup with what was saved', async () => {
  await launch();
  await setup().getByRole('button', { name: 'Skip setup' }).click();
  await expect(topBar()).toBeVisible();

  await topBar().getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('region', { name: 'Prerequisites' }).getByRole('button', { name: 'Run setup again' }).click();

  await expect(setup()).toBeVisible();
  await expect(setup().getByRole('heading', { name: 'Claude Code' })).toBeVisible();
  expect((await page.evaluate(() => window.sagelight.settings.get())).setupDone).toBe(false);
});

test('a skipped item on Done opens Settings', async () => {
  await launch();
  for (let step = 0; step < 5; step++)
    await footer()
      .getByRole('button', { name: /^(Next|Skip for now)$/ })
      .click();

  await setup().getByRole('listitem', { name: 'Jira' }).getByRole('button', { name: 'Fix in Settings' }).click();

  await expect(page.getByRole('region', { name: 'Jira' })).toBeVisible();
  expect((await page.evaluate(() => window.sagelight.settings.get())).setupDone).toBe(true);
});
