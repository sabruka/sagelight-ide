import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
let app: ElectronApplication;
let userData: string;
let home: string;

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'sagelight-e2e-'));
  home = mkdtempSync(join(tmpdir(), 'sagelight-e2e-home-'));
  // A bare shell and an empty HOME: the owner's login profile must never run in a test (it can start logins).
  app = await electron.launch({
    args: [root],
    env: { ...process.env, SAGELIGHT_USER_DATA: userData, SHELL: '/bin/sh', HOME: home },
  });
});

test.afterAll(async () => {
  await app.close();
  rmSync(userData, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

test('a shell tab runs commands, shows in the sessions list, and closes', async () => {
  const page = await app.firstWindow();
  const liveSessions = page.getByRole('list', { name: 'Live sessions' });

  await page.getByRole('button', { name: 'New terminal' }).click();
  await page.getByRole('menuitem', { name: 'Shell', exact: true }).click();

  const terminal = page.locator('[data-terminal]');
  await expect(terminal).toHaveCount(1);
  await expect(liveSessions.getByRole('listitem')).toHaveCount(1);
  await expect(liveSessions.getByText('working')).toBeVisible();

  await terminal.locator('.xterm-helper-textarea').pressSequentially('echo sagelight-ok');
  await terminal.locator('.xterm-helper-textarea').press('Enter');
  // The command line also contains the text, so wait for the output row that holds only it.
  await expect(terminal.locator('.xterm-rows > div').filter({ hasText: /^\s*sagelight-ok\s*$/ })).toHaveCount(1);

  const title = await liveSessions.getByRole('button').locator('.truncate').first().innerText();
  await page.getByRole('button', { name: `Close ${title}` }).click();

  await expect(terminal).toHaveCount(0);
  await expect(page.getByText('No sessions yet.')).toBeVisible();
});
