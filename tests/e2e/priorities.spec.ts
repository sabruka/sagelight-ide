// The priority list in Settings: entries added with +, reordered around the Basic Prioritization Algorithm, removed,
// and kept across a relaunch.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seedSetUpProfile } from './seed';

const root = join(import.meta.dirname, '..', '..');
let userData: string;
let app: ElectronApplication | undefined;

const launch = () => electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });

test.beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'sagelight-e2e-priorities-'));
  seedSetUpProfile(userData);
});

test.afterEach(async () => {
  await app?.close();
  app = undefined;
  rmSync(userData, { recursive: true, force: true });
});

const openSettings = async (page: Page) => {
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
  return page.getByRole('region', { name: 'Priorities' });
};

const rows = (section: ReturnType<Page['getByRole']>) =>
  section.getByRole('list', { name: 'Priority list' }).getByRole('listitem');

test('priorities are added with +, ordered around the algorithm, removed, and kept across a relaunch', async () => {
  app = await launch();
  const section = await openSettings(await app.firstWindow());
  const list = section.getByRole('list', { name: 'Priority list' });
  const names = () => rows(section).evaluateAll((items) => items.map((item) => item.getAttribute('aria-label')));
  await expect.poll(names).toEqual(['Basic Prioritization Algorithm']);
  await expect(list.getByRole('button', { name: 'Remove Basic Prioritization Algorithm' })).toHaveCount(0);

  const input = section.getByRole('textbox', { name: 'New priority' });
  for (const text of ['Sentry alerts', 'Docs tickets', 'PRs from jo-lee']) {
    await input.fill(text);
    await section.getByRole('button', { name: 'Add priority' }).click();
    await expect(list.getByRole('listitem', { name: text })).toBeVisible();
  }
  await expect
    .poll(names)
    .toEqual(['Sentry alerts', 'Docs tickets', 'PRs from jo-lee', 'Basic Prioritization Algorithm']);

  await list.getByRole('button', { name: 'Move Basic Prioritization Algorithm up' }).click();
  await expect
    .poll(names)
    .toEqual(['Sentry alerts', 'Docs tickets', 'Basic Prioritization Algorithm', 'PRs from jo-lee']);
  await list.getByRole('button', { name: 'Move Docs tickets down' }).click();
  await expect
    .poll(names)
    .toEqual(['Sentry alerts', 'Basic Prioritization Algorithm', 'Docs tickets', 'PRs from jo-lee']);
  await list.getByRole('button', { name: 'Remove PRs from jo-lee' }).click();
  await expect.poll(names).toEqual(['Sentry alerts', 'Basic Prioritization Algorithm', 'Docs tickets']);
  await app.close();

  app = await launch();
  const relaunched = await openSettings(await app.firstWindow());
  await expect
    .poll(() => rows(relaunched).evaluateAll((items) => items.map((item) => item.getAttribute('aria-label'))))
    .toEqual(['Sentry alerts', 'Basic Prioritization Algorithm', 'Docs tickets']);
});
