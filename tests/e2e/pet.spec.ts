// Picking a VPet in Settings, and adding one of your own, end to end with a throwaway profile.

import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
const bundled = join(root, 'resources', 'pets');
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

test('a pet picked in Settings plays in the top bar, changes what it does when clicked, and goes with None', async () => {
  app = await launch();
  const page = await app.firstWindow();
  const nav = page.getByRole('navigation', { name: 'Primary' });
  const header = page.locator('header');
  await expect(header.getByRole('button', { name: /^FLICKER/ })).toHaveCount(0);

  await nav.getByRole('button', { name: 'Settings' }).click();
  const picker = page.getByRole('combobox', { name: 'Pet' });
  await expect(picker.locator('option', { hasText: 'FLICKER' })).toHaveCount(1);
  await picker.selectOption('flicker');

  const pet = header.getByRole('button', { name: /^FLICKER is .+\.$/ });
  await expect(pet).toBeVisible();
  await expect(pet.locator('img')).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect(pet).toHaveAttribute('title', /^FLICKER is .+\.$/);
  const before = await pet.getAttribute('aria-label');
  await pet.click();
  await expect.poll(() => pet.getAttribute('aria-label')).not.toBe(before);

  await picker.selectOption('');
  await expect(header.getByRole('button', { name: /^FLICKER/ })).toHaveCount(0);
});

test('a pet the owner drops in their pets folder shows up in the picker, with its own action', async () => {
  app = await launch();
  const page = await app.firstWindow();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
  const picker = page.getByRole('combobox', { name: 'Pet' });
  await expect(picker.locator('option', { hasText: 'FLICKER' })).toHaveCount(1);

  const own = join(userData, 'pets');
  copyFileSync(join(bundled, 'flicker', 'flicker_dance_0.png'), join(own, 'gizmo_coding_0.png'));
  copyFileSync(join(bundled, 'flicker', 'flicker_dance_1.png'), join(own, 'gizmo_coding_1.png'));
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Intake' }).click();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();

  await page.getByRole('combobox', { name: 'Pet' }).selectOption('gizmo');
  await expect(page.locator('header').getByRole('button', { name: 'GIZMO is coding.' })).toBeVisible();
});
