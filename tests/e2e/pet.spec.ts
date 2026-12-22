// Picking a pet in Settings → Appearance, unlocking a hidden one with a key, and what the corner pet shows of the work,
// end to end with a throwaway profile. No spec holds a real key: the unlock test makes one up and hands main its hash
// through SAGELIGHT_TEST_PET_KEYS.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seedSetUpProfile } from './seed';

const root = join(import.meta.dirname, '..', '..');
let userData: string;
let app: ElectronApplication | undefined;

const launch = (env: Record<string, string> = {}) =>
  electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData, ...env } });
const openSettings = (page: Page) =>
  page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
const corner = (page: Page) => page.getByRole('complementary', { name: 'Pet' });
const cornerPet = (page: Page) => corner(page).getByRole('button');
const picker = (page: Page) => page.getByRole('button', { name: 'Pet:' });
const menu = (page: Page) => page.getByRole('menu', { name: 'Pet' });

test.beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'sagelight-e2e-pet-'));
});

test.afterEach(async () => {
  await app?.close();
  app = undefined;
  rmSync(userData, { recursive: true, force: true });
});

test('a pet picked from the dropdown idles in the corner, stays picked after a relaunch, and goes with None', async () => {
  seedSetUpProfile(userData);
  app = await launch();
  const page = await app.firstWindow();
  await expect(corner(page)).toHaveCount(0);

  await openSettings(page);
  await expect(picker(page)).toHaveAccessibleName('Pet: None');
  await picker(page).click();
  await expect(menu(page).getByRole('menuitemradio')).toHaveText(['None', 'Slime', 'Puppy', 'Kitten', 'Slirdy']);
  await expect(menu(page).getByRole('menuitemradio', { name: 'None' })).toHaveAttribute('aria-checked', 'true');
  await menu(page).getByRole('menuitemradio', { name: 'Slirdy' }).click();

  await expect(menu(page)).toHaveCount(0);
  await expect(picker(page)).toHaveAccessibleName('Pet: Slirdy');
  await expect(cornerPet(page)).toHaveAccessibleName('Slirdy · idle');
  // Drawn in the five paints of its greyscale palette, every fill and outline: ink, a body, a lighter tint, a
  // darker shade and a shine.
  const paints = await corner(page)
    .locator('[fill], [stroke]')
    .evaluateAll((shapes) => [
      ...new Set(shapes.flatMap((shape) => [shape.getAttribute('fill'), shape.getAttribute('stroke')])),
    ]);
  expect(paints.filter((paint) => paint !== null && paint !== 'none').sort()).toEqual([
    '#111111',
    '#737a85',
    '#b4b9c1',
    '#f3f4f6',
    '#ffffff',
  ]);
  await app.close();

  app = await launch();
  const relaunched = await app.firstWindow();
  await expect(cornerPet(relaunched)).toHaveAccessibleName('Slirdy · idle');
  await openSettings(relaunched);
  // By keyboard: the menu opens on the picked pet, and the arrow wraps from the last pet round to None.
  await picker(relaunched).focus();
  await relaunched.keyboard.press('Enter');
  await expect(menu(relaunched).getByRole('menuitemradio', { name: 'Slirdy' })).toBeFocused();
  await relaunched.keyboard.press('ArrowDown');
  await expect(menu(relaunched).getByRole('menuitemradio', { name: 'None' })).toBeFocused();
  await relaunched.keyboard.press('Enter');
  await expect(corner(relaunched)).toHaveCount(0);
  await expect(picker(relaunched)).toHaveAccessibleName('Pet: None');
});

test('a locked pet stays out of the dropdown until its key unlocks and picks it, and stays unlocked after a relaunch', async () => {
  // A key made up for this run; main learns only its hash.
  const key = `e2e-${randomUUID()}`;
  const hash = createHash('sha256').update(key).digest('hex');
  seedSetUpProfile(userData);
  app = await launch({ SAGELIGHT_TEST_PET_KEYS: JSON.stringify({ [hash]: 'slosslady' }) });
  const page = await app.firstWindow();
  await openSettings(page);
  await picker(page).click();
  await expect(menu(page).getByRole('menuitemradio')).toHaveText(['None', 'Slime', 'Puppy', 'Kitten', 'Slirdy']);
  await page.keyboard.press('Escape');

  const box = page.getByRole('textbox', { name: 'Pet key' });
  await box.fill('not the key');
  await box.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: "That key doesn't unlock anything." })).toBeVisible();
  await expect(picker(page)).toHaveAccessibleName('Pet: None');

  await box.fill(`  ${key.toUpperCase()} `);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Unlocked Slosslady' })).toBeVisible();
  await expect(box).toHaveValue('');
  await expect(picker(page)).toHaveAccessibleName('Pet: Slosslady');
  await expect(cornerPet(page)).toHaveAccessibleName('Slosslady · idle');
  await app.close();

  // Without the made-up key this time: the unlock is saved, not looked up again.
  app = await launch();
  const relaunched = await app.firstWindow();
  await expect(cornerPet(relaunched)).toHaveAccessibleName('Slosslady · idle');
  await openSettings(relaunched);
  await picker(relaunched).click();
  await expect(menu(relaunched).getByRole('menuitemradio')).toHaveText([
    'None',
    'Slime',
    'Puppy',
    'Kitten',
    'Slirdy',
    'Slosslady',
  ]);
  await expect(menu(relaunched).getByRole('menuitemradio', { name: 'Slosslady' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
});

test('the corner pet falls asleep once the owner has been away five minutes, and wakes on the next input', async () => {
  seedSetUpProfile(userData, { pet: 'kitten' });
  app = await launch();
  const page = await app.firstWindow();
  await expect(cornerPet(page)).toHaveAccessibleName('Kitten · idle');
  await expect(cornerPet(page)).toHaveAttribute('data-pose', 'idle');

  // The window's clock jumps ahead; nothing touches the window meanwhile.
  await page.clock.install();
  await page.clock.fastForward('05:30');
  await expect(cornerPet(page)).toHaveAccessibleName('Kitten · asleep');
  await expect(cornerPet(page)).toHaveAttribute('data-pose', 'sleep');

  await page.mouse.wheel(0, 40);
  await expect(cornerPet(page)).toHaveAccessibleName('Kitten · idle');
  await expect(cornerPet(page)).toHaveAttribute('data-pose', 'idle');
});

test('a pet saved before the slime, puppy and kitten, such as a VPet, reads as none', async () => {
  writeFileSync(join(userData, 'settings.json'), JSON.stringify({ settings: { setupDone: true, pet: 'flicker' } }));
  app = await launch();
  const page = await app.firstWindow();
  await expect(page.getByRole('heading', { level: 1, name: 'Intake' })).toBeVisible();
  await expect(corner(page)).toHaveCount(0);

  await openSettings(page);
  await expect(picker(page)).toHaveAccessibleName('Pet: None');
});
