import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IntakeSnapshot } from '../../src/shared/domain';
import { IPC } from '../../src/shared/ipc';
import { seedSetUpProfile } from './seed';

const root = join(import.meta.dirname, '..', '..');
let app: ElectronApplication;
let page: Page;
let userData: string;
const dialogs: string[] = [];

/** Replaces main's handlers so these tests keep proving the error states once the real handlers land. */
async function stubMain(channels: readonly string[], reply: { reject: true } | { resolve: unknown }) {
  await app.evaluate(
    ({ ipcMain }, { channels, reply }) => {
      for (const channel of channels) {
        ipcMain.removeHandler(channel);
        ipcMain.handle(channel, () => {
          if ('reject' in reply) throw new Error(`stubbed failure: ${channel}`);
          return reply.resolve;
        });
      }
    },
    { channels, reply },
  );
}

async function reloadWindow() {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.reload());
  await page.waitForLoadState('domcontentloaded');
}

const nav = () => page.getByRole('navigation', { name: 'Primary' });

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'sagelight-e2e-ui-'));
  seedSetUpProfile(userData);
  app = await electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });
  page = await app.firstWindow();
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.type());
    void dialog.dismiss();
  });
});

test.afterAll(async () => {
  await app.close();
  rmSync(userData, { recursive: true, force: true });
});

const tab = (label: string) => nav().getByRole('button', { name: label, exact: true });

test('the app opens on Intake, under a top bar with the Intake, Workspace, Planning, Factory, Workspace Maintenance and Settings tabs, no sidebar and no terminal panel', async () => {
  await expect(page.getByRole('heading', { level: 1, name: 'Intake' })).toBeVisible();
  await expect(tab('Intake')).toHaveAttribute('aria-current', 'page');
  await expect(nav().getByRole('button')).toHaveText([
    'Intake',
    'Workspace',
    'Planning',
    'Factory',
    'Workspace Maintenance',
    'Settings',
  ]);

  // The top bar runs the full width of the window, the brand and tabs sit in it, and the page starts at the left edge.
  const width = await page.evaluate(() => window.innerWidth);
  const bar = (await page.getByRole('banner').boundingBox())!;
  const tabs = (await nav().boundingBox())!;
  const main = (await page.getByRole('main').boundingBox())!;
  expect(bar).toMatchObject({ x: 0, y: 0, width });
  await expect(page.getByRole('banner')).toContainText('Sagelight');
  expect(tabs.y + tabs.height).toBeLessThanOrEqual(bar.height);
  expect(main).toMatchObject({ x: 0, y: bar.height, width });
  await expect(page.getByRole('list', { name: 'Live sessions' })).toHaveCount(0);
  // Claude opens in the owner's terminal app; the page runs to the bottom of this one.
  await expect(page.getByRole('region', { name: 'Terminal' })).toHaveCount(0);
  expect(main.y + main.height).toBe(await page.evaluate(() => window.innerHeight));
});

test('the top bar tabs switch views by click and by Cmd/Ctrl+digit', async () => {
  await tab('Settings').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(tab('Settings')).toHaveAttribute('aria-current', 'page');
  await expect(tab('Intake')).not.toHaveAttribute('aria-current');
  await tab('Intake').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Intake' })).toBeVisible();
  await expect(tab('Intake')).toHaveAttribute('aria-current', 'page');

  await page.keyboard.press('ControlOrMeta+2');
  await expect(page.getByRole('heading', { level: 1, name: 'Workspace', exact: true })).toBeVisible();
  await expect(tab('Workspace')).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('ControlOrMeta+3');
  await expect(page.getByRole('heading', { level: 1, name: 'Planning' })).toBeVisible();
  await expect(tab('Planning')).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('ControlOrMeta+4');
  await expect(page.getByRole('heading', { level: 1, name: 'Factory' })).toBeVisible();
  await expect(tab('Factory')).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('ControlOrMeta+5');
  await expect(page.getByRole('heading', { level: 1, name: 'Workspace Maintenance' })).toBeVisible();
  await expect(tab('Workspace Maintenance')).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('ControlOrMeta+6');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(tab('Settings')).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('ControlOrMeta+1');
  await expect(page.getByRole('heading', { level: 1, name: 'Intake' })).toBeVisible();
  await expect(tab('Intake')).toHaveAttribute('aria-current', 'page');
  // A digit with no tab does nothing.
  await page.keyboard.press('ControlOrMeta+7');
  await expect(page.getByRole('heading', { level: 1, name: 'Intake' })).toBeVisible();
});

test('every view shows an inline error, with Retry, when the API rejects', async () => {
  await stubMain([IPC.intake.getSnapshot, IPC.settings.get, IPC.settings.checkPrerequisites], {
    reject: true,
  });
  await reloadWindow();

  const intakeError = page.getByRole('alert');
  await expect(intakeError).toContainText("Couldn't load Intake");
  await expect(intakeError).toContainText('stubbed failure: intake:getSnapshot');
  await expect(intakeError).not.toContainText('Error invoking remote method');

  const empty: IntakeSnapshot = {
    entries: [],
    sources: {
      jira: { state: 'idle' },
      slack: { state: 'idle' },
      github: { state: 'idle' },
      alerts: { state: 'idle' },
    },
    refreshing: false,
    lastRefreshedAt: null,
    rankedBy: null,
    rankingNotice: null,
  };
  await stubMain([IPC.intake.getSnapshot], { resolve: empty });
  await intakeError.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('Nothing here yet')).toBeVisible();
  // The focus lives in settings, so its failed load shows on the Focus bar and Intake still works.
  await expect(page.getByRole('alert').filter({ hasText: "Couldn't load the focus" })).toContainText(
    'stubbed failure: settings:get',
  );

  await nav().getByRole('button', { name: 'Settings' }).click();
  const prerequisites = page.getByRole('region', { name: 'Prerequisites' }).getByRole('alert');
  await expect(prerequisites).toContainText('stubbed failure: settings:checkPrerequisites');
  await expect(page.getByRole('alert').filter({ hasText: "Couldn't load settings" })).toContainText(
    'stubbed failure: settings:get',
  );

  // Errors never block: the shell still navigates.
  await nav().getByRole('button', { name: 'Intake' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Intake' })).toBeVisible();
  expect(dialogs).toEqual([]);
});
