import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seedSetUpProfile } from './seed';

const root = join(import.meta.dirname, '..', '..');
let app: ElectronApplication;
let userData: string;

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'sagelight-e2e-'));
  seedSetUpProfile(userData);
  app = await electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });
});

test.afterAll(async () => {
  await app.close();
  rmSync(userData, { recursive: true, force: true });
});

test('renders the top bar and exposes every API area', async () => {
  const page = await app.firstWindow();

  const nav = page.getByRole('navigation', { name: 'Primary' });
  for (const label of ['Intake', 'Planning', 'Workspace Maintenance', 'Settings']) {
    await expect(nav.getByRole('button', { name: label })).toBeVisible();
  }

  const areas = await page.evaluate(() => Object.keys(window.sagelight).sort());
  expect(areas).toEqual([
    'assistant',
    'feedback',
    'intake',
    'itemState',
    'launches',
    'maintenance',
    'pets',
    'planning',
    'pullRequests',
    'settings',
    'tickets',
    'workspace',
  ]);
});
