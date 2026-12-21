import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PETS_SHOWN } from '../../src/shared/domain';
import { seedSetUpProfile } from './seed';

const root = join(import.meta.dirname, '..', '..');
let userData: string;
let app: ElectronApplication | undefined;

const launch = () => electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });

test.beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'sagelight-e2e-themes-'));
  seedSetUpProfile(userData);
});

test.afterEach(async () => {
  await app?.close();
  app = undefined;
  rmSync(userData, { recursive: true, force: true });
});

/** Each theme, and one thing on screen that only it paints. */
const THEMES = [
  {
    label: 'Future',
    id: 'future',
    painted: (page: Page) => page.evaluate(() => getComputedStyle(document.body).fontFamily),
    expected: 'Share Tech Mono',
  },
  {
    label: 'Orchid',
    id: 'orchid',
    painted: (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    expected: 'rgb(25, 15, 28)', // the aubergine canvas
  },
];

for (const { label, id, painted, expected } of THEMES) {
  test(`${label}, picked in Settings, applies at once, without a reload, and survives a relaunch`, async () => {
    app = await launch();
    const page = await app.firstWindow();
    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-theme', 'default');
    await page.evaluate(() => Object.assign(window, { sameDocument: true }));

    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
    const card = page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: label });
    await card.click();

    await expect(html).toHaveAttribute('data-theme', id);
    await expect(card).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => painted(page)).toContain(expected);
    expect(await page.evaluate(() => 'sameDocument' in window)).toBe(true);
    await app.close();

    app = await launch();
    const relaunched = await app.firstWindow();
    await expect(relaunched.locator('html')).toHaveAttribute('data-theme', id);
    await expect.poll(() => painted(relaunched)).toContain(expected);
    await relaunched.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
    await expect(relaunched.getByRole('radio', { name: label })).toHaveAttribute('aria-checked', 'true');
  });
}

test('with pets off, Appearance shows Pets as Coming Soon!, and no pet plays even when one was picked', async () => {
  test.skip(PETS_SHOWN, 'Pets are on');
  seedSetUpProfile(userData, { pet: 'flicker' });
  app = await launch();
  const page = await app.firstWindow();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();

  await expect(page.getByRole('note', { name: 'Pets' })).toHaveText('PetsComing Soon!');
  await expect(page.getByRole('combobox', { name: 'Pet' })).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Pet' })).toHaveCount(0);
});
