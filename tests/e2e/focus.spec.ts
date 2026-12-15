// Focus modes and the on-call and support settings, end to end in background mode with a throwaway profile. Offline and free:
// the sandbox fake `gh` (playwright.config.ts) serves the invented GitHub fixture and SAGELIGHT_CLAUDE=off keeps
// Claude Code out. The fixture holds a review request (#412), the owner's open PR (#88), a draft (#91) and an issue (#7),
// which the heuristic ranks #412, #88 (the owner's open PR weighs more), #91 (a draft), #7.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seedSetUpProfile } from './seed';

const root = join(import.meta.dirname, '..', '..');
const fixture = join(root, 'src', 'main', 'infra', 'github', 'fixtures', 'search.json');
const REVIEW = 'Add retry budget to the invoice exporter';
const OWN_PR = 'Cache feature flags per request';
const DRAFT = 'WIP: split the settings page';
const ISSUE = 'Exporter drops rows with unicode names';
let scratch: string;
let app: ElectronApplication;
let page: Page;

async function launch(): Promise<void> {
  app = await electron.launch({
    args: [root],
    env: {
      ...process.env,
      SAGELIGHT_USER_DATA: join(scratch, 'profile'),
      SAGELIGHT_CLAUDE: 'off',
      SAGELIGHT_FAKE_GH_FIXTURE: fixture,
    },
  });
  page = await app.firstWindow();
}

const intakeList = () => page.getByRole('list', { name: 'Intake items' });
const chip = (name: string) => page.getByRole('group', { name: 'Focus' }).getByRole('button', { name });

/** Intake top to bottom: `# Label` for a group header, the row's title for a row. */
const listed = () =>
  intakeList()
    .locator('h3, li[aria-label]')
    .evaluateAll((nodes) =>
      nodes.map((node) => (node.tagName === 'H3' ? `# ${node.textContent}` : node.getAttribute('aria-label'))),
    );

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-focus-e2e-'));
  seedSetUpProfile(join(scratch, 'profile'));
  await launch();
  await page.evaluate(() => window.sagelight.intake.refresh());
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('with no focus, the list is one ranked group with the owner’s open PR high in it, and alerts wait for a team', async () => {
  await expect(chip('Features')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(listed).toEqual([REVIEW, OWN_PR, DRAFT, ISSUE]);
  const { alerts } = (await page.evaluate(() => window.sagelight.intake.getSnapshot())).sources;
  expect(alerts).toEqual({ state: 'needs-setup', hint: 'Set your team in Settings → On-Call' });
});

test('toggling Features, then also Support, reorders the list under group headers', async () => {
  await chip('Features').click();

  await expect(chip('Features')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(listed).toEqual(['# Features', ISSUE, '# Everything else', REVIEW, OWN_PR, DRAFT]);

  await chip('Support').click();

  await expect.poll(listed).toEqual(['# Features', ISSUE, '# Support', REVIEW, '# Everything else', OWN_PR, DRAFT]);
});

test('j walks the grouped order', async () => {
  const current = intakeList().locator('li[aria-current="true"]');
  await expect(current).toHaveAttribute('aria-label', ISSUE);

  await page.keyboard.press('j');
  await expect(current).toHaveAttribute('aria-label', REVIEW);
  await page.keyboard.press('j');
  await expect(current).toHaveAttribute('aria-label', OWN_PR);
});

test('the selection survives a relaunch', async () => {
  await app.close();
  await launch();

  await expect(chip('Features')).toHaveAttribute('aria-pressed', 'true');
  await expect(chip('Support')).toHaveAttribute('aria-pressed', 'true');
  await expect(chip('On-Call')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(listed).toEqual(['# Features', ISSUE, '# Support', REVIEW, '# Everything else', OWN_PR, DRAFT]);
  expect((await page.evaluate(() => window.sagelight.settings.get())).focus).toEqual(['features', 'support']);
});

test('clicking a group header collapses it, j skips its rows, and it stays collapsed after a relaunch', async () => {
  const header = (name: string) => intakeList().getByRole('button', { name, exact: true });
  const current = intakeList().locator('li[aria-current="true"]');
  await header('Support').click();

  await expect(header('Support')).toHaveAttribute('aria-expanded', 'false');
  await expect(header('Features')).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(listed).toEqual(['# Features', ISSUE, '# Support', '# Everything else', OWN_PR, DRAFT]);
  await expect(current).toHaveAttribute('aria-label', ISSUE);
  await page.keyboard.press('j');
  await expect(current).toHaveAttribute('aria-label', OWN_PR);

  await app.close();
  await launch();

  await expect.poll(listed).toEqual(['# Features', ISSUE, '# Support', '# Everything else', OWN_PR, DRAFT]);
  expect((await page.evaluate(() => window.sagelight.settings.get())).collapsedGroups).toEqual(['support']);

  await header('Support').click();
  await expect.poll(listed).toEqual(['# Features', ISSUE, '# Support', REVIEW, '# Everything else', OWN_PR, DRAFT]);
});

test('the Settings On-Call inputs save channels without their # and teams, and alerts then run', async () => {
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
  const section = page.getByRole('region', { name: 'On-Call' });
  const channels = section.getByRole('textbox', { name: 'On-call Slack channels' });
  const teams = section.getByRole('textbox', { name: 'On-call teams' });
  await expect(channels).toHaveValue('');

  await channels.fill('#ask-invented, ask-other');
  await channels.press('Enter');
  await teams.fill('invented-team');
  await teams.press('Enter');

  await expect(channels).toHaveValue('ask-invented, ask-other');
  await expect(teams).toHaveValue('invented-team');
  expect((await page.evaluate(() => window.sagelight.settings.get())).onCall).toEqual({
    channels: ['ask-invented', 'ask-other'],
    teams: ['invented-team'],
  });

  // With a team set, the alert source runs on a full refresh; Claude is off here, so it fails instead of asking for setup.
  await page.evaluate(() => window.sagelight.intake.refresh());
  const { alerts } = (await page.evaluate(() => window.sagelight.intake.getSnapshot())).sources;
  expect(alerts).toMatchObject({ state: 'error', message: expect.stringContaining('SAGELIGHT_CLAUDE=off') });
});

test('the one review channel in Settings starts empty and saves a channel name without its #', async () => {
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
  const channel = page.getByRole('region', { name: 'GitHub' }).getByRole('textbox', { name: 'Review channel' });
  await expect(channel).toHaveValue('');
  await expect(page.getByRole('region', { name: 'Support' })).toHaveCount(0);

  await channel.fill('#invented-reviews');
  await channel.press('Enter');

  await expect(channel).toHaveValue('invented-reviews');
  expect((await page.evaluate(() => window.sagelight.settings.get())).reviewChannel).toBe('invented-reviews');
});
