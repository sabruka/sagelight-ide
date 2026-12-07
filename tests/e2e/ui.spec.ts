import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IntakeSnapshot } from '../../src/shared/domain';
import { IPC } from '../../src/shared/ipc';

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

test('the sidebar switches views by click and by Cmd/Ctrl+digit', async () => {
  for (const label of ['Settings', 'Intake']) {
    await nav().getByRole('button', { name: label }).click();
    await expect(nav().getByRole('button', { name: label })).toHaveAttribute('aria-current', 'page');
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Intake' })).toBeVisible();

  await page.keyboard.press('ControlOrMeta+2');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+1');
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
