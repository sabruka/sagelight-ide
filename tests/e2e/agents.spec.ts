import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
let app: ElectronApplication;
let page: Page;
let userData: string;

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'sagelight-e2e-agents-'));
  app = await electron.launch({ args: [root], env: { ...process.env, SAGELIGHT_USER_DATA: userData } });
  page = await app.firstWindow();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Agents' }).click();
});

test.afterAll(async () => {
  await app.close();
  rmSync(userData, { recursive: true, force: true });
});

const agentList = () => page.getByRole('list', { name: 'Agents' });
const agentItem = (text: string) => agentList().getByRole('listitem').filter({ hasText: text });

test('lists the four seeded agents', async () => {
  await expect(agentList().getByRole('listitem')).toHaveCount(4);
  for (const name of ['alert-scout', 'jira-scout', 'prioritizer', 'slack-scout']) {
    await expect(agentItem(name)).toBeVisible();
  }
});

test('saves an edited agent to disk', async () => {
  const path = join(userData, 'agents', 'jira-scout.md');
  await agentItem('jira-scout').getByRole('button').click();
  const editor = page.getByRole('textbox', { name: 'Agent file' });
  const original = readFileSync(path, 'utf8');
  const edited = original.replace(/^description: .*$/m, 'description: Edited in the e2e test.');

  await editor.fill(edited);
  await page.getByRole('button', { name: 'Save' }).click();

  await expect.poll(() => readFileSync(path, 'utf8')).toBe(edited);
  await expect(agentItem('jira-scout')).toContainText('Edited in the e2e test.');
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
});

test('disables Save while the draft is invalid', async () => {
  await page.getByRole('textbox', { name: 'Agent file' }).fill('---\ndescription: no name\n---\n');

  await expect(page.getByText('name is required')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
});

test('shows the error badge for an invalid file written outside the app', async () => {
  writeFileSync(join(userData, 'agents', 'broken.md'), 'no front matter at all\n');

  await expect(agentItem('broken.md')).toContainText('Invalid');
  await expect(agentItem('broken.md')).toContainText('missing front matter');
});

test('Open folder asks the desktop to open the agents folder', async () => {
  const callsFile = join(userData, 'desktop-calls.jsonl');
  const calls = () =>
    existsSync(callsFile)
      ? readFileSync(callsFile, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line) as unknown)
      : [];

  await page.getByRole('button', { name: 'Open folder' }).click();

  await expect.poll(calls).toContainEqual({ type: 'openPath', path: join(userData, 'agents') });
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('opens the agent in a Claude terminal with its definition passed inline', async () => {
  await agentItem('prioritizer').getByRole('button').click();
  await page.getByRole('button', { name: 'Open in terminal' }).click();

  // playwright.config.ts puts a fake `claude` first on PATH; it echoes its arguments.
  const terminal = page.locator('[data-terminal]');
  await expect(terminal).toHaveCount(1);
  // The inline JSON is long and scrolls the start out of view, so assert on its tail.
  await expect(terminal).toContainText('"model":"claude-opus-5-5"}} --agent prioritizer');
  await expect(page.getByRole('alert')).toHaveCount(0);
});
