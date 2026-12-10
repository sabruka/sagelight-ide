// Planning: a project started from an epic in a fake Jira, its board, the flow editor, and the project file. The planning
// folder is a temp folder, Claude is off, and every Jira and Confluence request goes to the fake.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeJira, type FakeIssue, type FakeJira } from './fake-jira';

const root = join(import.meta.dirname, '..', '..');

test.describe.configure({ mode: 'serial' });

const FIGMA = 'https://www.figma.com/file/abc123/Checkout';
const RFC = 'https://acme.atlassian.net/wiki/spaces/ENG/pages/4242/Checkout+RFC';
const FILE = 'PLAT-700_checkout_redesign.json';

let scratch: string;
let userData: string;
let folder: string;
let fake: FakeJira;
let app: ElectronApplication;
let page: Page;

const issue = (over: Partial<FakeIssue> & Pick<FakeIssue, 'key' | 'summary'>): FakeIssue => ({
  status: 'To Do',
  category: 'new',
  assignee: null,
  sprint: null,
  flagged: false,
  development: null,
  updated: '2026-12-08T09:00:00.000Z',
  ...over,
});

const node = (name: string) => page.getByRole('button', { name, exact: true });
const projectFile = (name = FILE) =>
  JSON.parse(readFileSync(join(folder, name), 'utf8')) as {
    nodes: { id: string; label: string; x: number }[];
    status: Record<string, { state: string; manual: string | null }>;
  };

async function launch() {
  app = await electron.launch({
    args: [root],
    env: {
      ...process.env,
      SAGELIGHT_USER_DATA: userData,
      SAGELIGHT_CLAUDE: 'off',
      SAGELIGHT_FAKE_JIRA_API: fake.url,
      SAGELIGHT_FAKE_JIRA_WRITES: '',
    },
  });
  page = await app.firstWindow();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Planning' }).click();
}

test.beforeAll(async () => {
  fake = await startFakeJira();
  fake.issues.set(
    'PLAT-700',
    issue({
      key: 'PLAT-700',
      summary: 'Checkout redesign',
      status: 'In Progress',
      category: 'indeterminate',
      issuetype: 'Epic',
      description: {
        type: 'doc',
        version: 1,
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Mocks in ' },
              { type: 'text', text: 'Figma', marks: [{ type: 'link', attrs: { href: FIGMA } }] },
              { type: 'text', text: `, and the RFC is ${RFC}.` },
            ],
          },
        ],
      },
    }),
  );
  fake.issues.set(
    'PLAT-701',
    issue({
      key: 'PLAT-701',
      summary: 'Build the new cart',
      status: 'In Progress',
      category: 'indeterminate',
      parent: 'PLAT-700',
    }),
  );
  fake.issues.set(
    'PLAT-702',
    issue({ key: 'PLAT-702', summary: '[QA] Checkout pass', labels: ['QA'], parent: 'PLAT-700' }),
  );
  fake.pages.set('4242', {
    title: 'Checkout RFC',
    storage:
      '<table><tbody><tr><th><p>Owner</p></th><td><p>Ana</p></td></tr><tr><th><p>Document status</p></th><td><p><ac:structured-macro ac:name="status"><ac:parameter ac:name="title">APPROVED</ac:parameter></ac:structured-macro></p></td></tr></tbody></table>',
  });

  scratch = mkdtempSync(join(tmpdir(), 'sagelight-planning-e2e-'));
  userData = join(scratch, 'profile');
  folder = join(scratch, 'planning');
  mkdirSync(userData);
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({
      settings: { jira: { site: 'https://acme.atlassian.net', email: 'owner@example.test' }, planningFolder: folder },
    }),
  );
  await launch();
});

test.afterAll(async () => {
  await app?.close();
  await fake?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('creates a project from an epic in Jira', async () => {
  await page.getByRole('textbox', { name: 'Start link' }).fill('PLAT-700');
  await page.getByRole('button', { name: 'Look up' }).click();
  await expect(page.getByTestId('chosen-epic')).toHaveText('PLAT-700');
  await expect(page.getByRole('textbox', { name: 'Project title' })).toHaveValue('Checkout redesign');

  // The epic's links are offered; nothing is added until ticked.
  const figma = page.getByRole('checkbox', { name: new RegExp(FIGMA) });
  const rfc = page.getByRole('checkbox', { name: new RegExp(RFC.replace(/[.+]/g, '\\$&')) });
  await expect(figma).not.toBeChecked();
  await figma.check();
  await rfc.check();
  await page.getByRole('button', { name: 'Create project' }).click();

  await expect(page.getByRole('combobox', { name: 'Project' })).toContainText('PLAT-700 · Checkout redesign');
  expect(existsSync(join(folder, FILE))).toBe(true);
  expect(fake.requests.some((r) => r.method === 'GET' && r.path === '/rest/api/3/issue/PLAT-700')).toBe(true);
});

test('the board shows the 8 nodes in their detected states', async () => {
  // The first read goes through the fake Jira and Confluence; under a full suite's load it can pass 5 s.
  await expect(node('Technical Design / RFC, Completed')).toBeVisible({ timeout: 15_000 });
  for (const name of [
    'Feature Pitch, Completed',
    'Plan / PRD, Blocked',
    'Design, In Progress',
    'Development, In Progress',
    'Testing / QA, Not Started',
    'Release, Not Started',
    'Maintenance, Not Started',
  ]) {
    await expect(node(name)).toBeVisible();
  }
  await expect(page.locator('button[data-state]')).toHaveCount(8);
  expect(fake.requests.some((r) => r.path === '/wiki/api/v2/pages/4242')).toBe(true);
});

test('a click sets a state, and Back to detected undoes it', async () => {
  await node('Release, Not Started').click();
  await page
    .getByRole('menu', { name: 'Release state' })
    .getByRole('menuitem', { name: /^Blocked/ })
    .click();
  await expect(node('Release, Blocked')).toBeVisible();
  await expect(node('Release, Blocked')).toContainText('set by hand');
  await expect.poll(() => projectFile().status['release']?.manual).toBe('blocked');

  await node('Release, Blocked').click();
  await page.getByRole('menuitem', { name: /^Back to detected/ }).click();
  await expect(node('Release, Not Started')).toBeVisible();
  await expect.poll(() => projectFile().status['release']?.manual).toBeNull();
});

test('Not Needed asks first', async () => {
  await node('Maintenance, Not Started').click();
  await page.getByRole('menuitem', { name: /^Not Needed/ }).click();
  const confirm = page.getByRole('group', { name: 'Confirm Not Needed' });
  await expect(confirm).toContainText('Mark Maintenance Not Needed?');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await page.keyboard.press('Escape');
  await expect(node('Maintenance, Not Started')).toBeVisible();

  await node('Maintenance, Not Started').click();
  await page.getByRole('menuitem', { name: /^Not Needed/ }).click();
  await page.getByRole('group', { name: 'Confirm Not Needed' }).getByRole('button', { name: 'Confirm' }).click();
  await expect(node('Maintenance, Not Needed')).toBeVisible();
});

test('the editor adds, renames and deletes a node and an arrow, and refuses a loop', async () => {
  await page.getByRole('button', { name: 'Add node' }).click();
  const editor = page.getByRole('region', { name: 'Edit node' });
  const name = editor.getByRole('textbox', { name: 'Node name' });
  await expect(name).toHaveValue('New step');
  await name.fill('Sign-off');
  await name.press('Enter');
  await expect(node('Sign-off, Not Started')).toBeVisible();

  await editor.getByRole('combobox', { name: 'Add arrow to' }).selectOption({ label: 'Release' });
  const arrow = editor.getByRole('button', { name: 'Delete arrow from Sign-off to Release' });
  await expect(arrow).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(9);
  await arrow.click();
  await expect(arrow).toHaveCount(0);
  await expect(page.locator('.react-flow__edge')).toHaveCount(8);

  // Development already leads back from Plan / PRD, so an arrow the other way would make a loop.
  await node('Development, In Progress').click();
  await page.getByRole('menuitem', { name: 'Edit node' }).click();
  await expect(editor.getByRole('textbox', { name: 'Node name' })).toHaveValue('Development');
  await editor.getByRole('combobox', { name: 'Add arrow to' }).selectOption({ label: 'Plan / PRD' });
  await expect(page.getByRole('alert')).toContainText('would make a loop');
  await expect(page.locator('.react-flow__edge')).toHaveCount(8);

  await node('Sign-off, Not Started').click();
  await page.getByRole('menuitem', { name: 'Edit node' }).click();
  await editor.getByRole('button', { name: 'Delete node' }).click();
  await page.getByRole('group', { name: 'Confirm delete node' }).getByRole('button', { name: 'Delete' }).click();
  await expect(node('Sign-off, Not Started')).toHaveCount(0);
  await expect.poll(() => projectFile().nodes.length).toBe(8);
});

test('holding a node for a second moves it', async () => {
  const before = projectFile().nodes.find((n) => n.id === 'pitch')!.x;
  const box = (await node('Feature Pitch, Completed').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1200);
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => projectFile().nodes.find((n) => n.id === 'pitch')!.x).toBeGreaterThan(before);
  // A hold is not a click: no menu opened.
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('reopening the app keeps the project', async () => {
  await app.close();
  await launch();
  await expect(page.getByRole('combobox', { name: 'Project' })).toContainText('PLAT-700 · Checkout redesign');
  await expect(node('Maintenance, Not Needed')).toBeVisible();
  await expect(page.locator('button[data-state]')).toHaveCount(8);
});

test('deletes the project after its inline confirm', async () => {
  await page.getByRole('button', { name: 'Delete project' }).click();
  const confirm = page.getByRole('group', { name: 'Confirm delete project' });
  await expect(confirm).toContainText(FILE);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  expect(existsSync(join(folder, FILE))).toBe(true);

  await page.getByRole('button', { name: 'Delete project' }).click();
  await page.getByRole('group', { name: 'Confirm delete project' }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('textbox', { name: 'Start link' })).toBeVisible();
  expect(existsSync(join(folder, FILE))).toBe(false);
});

test('with no epic found, creates one after its confirm', async () => {
  await page.getByRole('textbox', { name: 'Start link' }).fill(FIGMA);
  await page.getByRole('textbox', { name: 'Project title' }).fill('Gift cards');
  await page.getByRole('button', { name: 'Look up' }).click();
  await expect(page.getByText('No epic found yet.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'New epic name' })).toHaveValue('Gift cards');
  await page.getByRole('textbox', { name: 'New epic project' }).fill('PLAT');
  await page.getByRole('button', { name: 'Create epic' }).click();
  const confirm = page.getByRole('group', { name: 'Confirm create epic' });
  await expect(confirm).toContainText('Create the epic “Gift cards” in PLAT?');
  expect(fake.requests.some((r) => r.method === 'POST' && r.path === '/rest/api/3/issue')).toBe(false);
  await confirm.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByTestId('chosen-epic')).toHaveText('PLAT-901');
  const created = fake.requests.find((r) => r.method === 'POST' && r.path === '/rest/api/3/issue');
  expect(created?.body).toEqual({
    fields: { project: { key: 'PLAT' }, issuetype: { name: 'Epic' }, summary: 'Gift cards' },
  });

  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('combobox', { name: 'Project' })).toContainText('PLAT-901 · Gift cards');
  await expect(node('Design, In Progress')).toBeVisible();
  expect(existsSync(join(folder, 'PLAT-901_gift_cards.json'))).toBe(true);
});
