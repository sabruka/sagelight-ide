// Picking a pet in Settings → Appearance, end to end with a throwaway profile.

import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seedSetUpProfile } from './seed';

const root = join(import.meta.dirname, '..', '..');
let userData: string;
let app: ElectronApplication | undefined;

const launch = () => electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });

test.beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'sagelight-e2e-pet-'));
});

test.afterEach(async () => {
  await app?.close();
  app = undefined;
  rmSync(userData, { recursive: true, force: true });
});

test('a pet picked in Settings idles in the corner, stays picked after a relaunch, and goes with None', async () => {
  seedSetUpProfile(userData);
  app = await launch();
  const page = await app.firstWindow();
  const corner = page.getByRole('complementary', { name: 'Pet' });
  await expect(corner).toHaveCount(0);

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
  const picker = page.getByRole('radiogroup', { name: 'Pet' });
  await expect(picker.getByRole('radio')).toHaveText(['None', 'Slime', 'Puppy', 'Kitten', 'Slirdy']);
  await expect(picker.getByRole('radio', { name: 'None' })).toHaveAttribute('aria-checked', 'true');
  await picker.getByRole('radio', { name: 'Slirdy' }).click();

  await expect(picker.getByRole('radio', { name: 'Slirdy' })).toHaveAttribute('aria-checked', 'true');
  await expect(corner.getByRole('button', { name: 'Slirdy' })).toBeVisible();
  // Drawn in black, white and grey only.
  const paints = await corner
    .locator('[fill], [stroke]')
    .evaluateAll((shapes) => [
      ...new Set(shapes.flatMap((shape) => [shape.getAttribute('fill'), shape.getAttribute('stroke')])),
    ]);
  expect(paints.filter((paint) => paint !== null && paint !== 'none').sort()).toEqual([
    '#111111',
    '#9ca3af',
    '#ffffff',
  ]);
  await app.close();

  app = await launch();
  const relaunched = await app.firstWindow();
  await expect(
    relaunched.getByRole('complementary', { name: 'Pet' }).getByRole('button', { name: 'Slirdy' }),
  ).toBeVisible();
  await relaunched.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
  await relaunched.getByRole('radiogroup', { name: 'Pet' }).getByRole('radio', { name: 'None' }).click();
  await expect(relaunched.getByRole('complementary', { name: 'Pet' })).toHaveCount(0);
});

test('a pet saved before the slime, puppy and kitten, such as a VPet, reads as none', async () => {
  writeFileSync(join(userData, 'settings.json'), JSON.stringify({ settings: { setupDone: true, pet: 'flicker' } }));
  app = await launch();
  const page = await app.firstWindow();
  await expect(page.getByRole('heading', { level: 1, name: 'Intake' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Pet' })).toHaveCount(0);

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('radiogroup', { name: 'Pet' }).getByRole('radio', { name: 'None' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
});
