import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
let userData: string;
let app: ElectronApplication | undefined;

const launch = () => electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });

test.beforeAll(() => {
  userData = mkdtempSync(join(tmpdir(), 'sagelight-e2e-themes-'));
});

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

test.afterAll(() => {
  rmSync(userData, { recursive: true, force: true });
});

test('a theme picked in Settings applies at once, without a reload, and survives a relaunch', async () => {
  app = await launch();
  const page = await app.firstWindow();
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'default');
  await page.evaluate(() => Object.assign(window, { sameDocument: true }));

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
  const future = page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Future' });
  await future.click();

  await expect(html).toHaveAttribute('data-theme', 'future');
  await expect(future).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('Share Tech Mono');
  expect(await page.evaluate(() => 'sameDocument' in window)).toBe(true);
  await app.close();

  app = await launch();
  const relaunched = await app.firstWindow();
  await expect(relaunched.locator('html')).toHaveAttribute('data-theme', 'future');
  await relaunched.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
  await expect(relaunched.getByRole('radio', { name: 'Future' })).toHaveAttribute('aria-checked', 'true');
});
