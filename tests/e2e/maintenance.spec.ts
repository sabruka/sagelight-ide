// Workspace Maintenance, end to end with a throwaway profile: a real git repo with one Claude worktree and one of the
// owner's own, a fake Claude temp folder, and the sandbox's fake docker. Nothing outside the scratch folder is touched.

import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
const DAY = 86_400_000;

let scratch: string;
let repo: string;
let claudeTree: string;
let ownTree: string;
let claudeTmp: string;
let dockerLog: string;
let app: ElectronApplication;
let page: Page;

const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Invented', '-c', 'user.email=invented@example.test', '-C', repo, ...args]);

/** Sets a file or folder, and everything in it, to `days` ago. */
function age(path: string, days: number) {
  const at = new Date(Date.now() - days * DAY);
  if (statSync(path).isDirectory()) for (const child of readdirSync(path)) age(join(path, child), days);
  utimesSync(path, at, at);
}

const section = (name: string) => page.getByRole('region', { name });

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'sagelight-maintenance-e2e-')));
  const userData = join(scratch, 'profile');
  const repos = join(scratch, 'git');
  repo = join(repos, 'web');
  mkdirSync(userData);
  mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'README.md'), 'Invented repo.\n');
  git('add', '.');
  git('commit', '-qm', 'Initial commit');
  claudeTree = join(repo, '.claude', 'worktrees', 'agent-a1');
  ownTree = join(repos, 'web-feature');
  git('worktree', 'add', '-q', '-b', 'worktree-agent-a1', claudeTree);
  git('worktree', 'add', '-q', '-b', 'feature', ownTree);
  age(claudeTree, 12);
  age(join(repo, '.git', 'worktrees', 'agent-a1'), 12);

  claudeTmp = join(scratch, 'claude-tmp');
  for (const dir of ['-Users-me-git-web/old-session', '-Users-me-git-web/new-session']) {
    mkdirSync(join(claudeTmp, dir), { recursive: true });
    writeFileSync(join(claudeTmp, dir, 'out.txt'), 'x');
  }
  age(join(claudeTmp, '-Users-me-git-web/old-session'), 20);

  const df = join(scratch, 'docker-df.jsonl');
  writeFileSync(
    df,
    '{"Active":"3","Reclaimable":"50.33GB (96%)","Size":"52.01GB","TotalCount":"62","Type":"Images"}\n',
  );
  dockerLog = join(scratch, 'docker.log');

  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({ settings: { autoRefresh: { free: null, claude: null }, repoFolders: [repos] } }),
  );
  app = await electron.launch({
    args: [root],
    env: {
      ...process.env,
      SAGELIGHT_USER_DATA: userData,
      SAGELIGHT_CLAUDE_TMP: claudeTmp,
      SAGELIGHT_FAKE_DOCKER_DF: df,
      SAGELIGHT_FAKE_DOCKER_LOG: dockerLog,
    },
  });
  page = await app.firstWindow();
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('button', { name: 'Workspace Maintenance' })
    .click();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('the tab sits after Intake, Workspace, Planning and Factory', async () => {
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('button')).toHaveText([
    'Intake',
    'Workspace',
    'Planning',
    'Factory',
    'Workspace Maintenance',
    'Settings',
  ]);
  await expect(page.getByRole('heading', { level: 1, name: 'Workspace Maintenance' })).toBeVisible();
});

/** The Clear control leads its section: `upper` sits wholly above `lower`. */
async function expectAbove(upper: Locator, lower: Locator): Promise<void> {
  const [top, bottom] = [await upper.boundingBox(), await lower.boundingBox()];
  expect(top!.y + top!.height).toBeLessThanOrEqual(bottom!.y);
}

test("lists Claude's worktrees, not the owner's, and clears those older than the days picked", async () => {
  const trees = section('Worktrees');
  const rows = trees.getByRole('listitem');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('.claude/worktrees/agent-a1');
  await expect(rows.first()).toContainText('worktree-agent-a1');
  await expect(trees).not.toContainText('web-feature');
  await expect(trees.getByTestId('total')).toContainText('1 worktree');
  await expectAbove(trees.getByRole('button', { name: /^Clear worktrees older than/ }), rows.first());

  const days = trees.getByRole('spinbutton', { name: 'Older than (days)' });
  await expect(days).toHaveValue('7');
  await trees.getByRole('button', { name: 'More days' }).click();
  await expect(days).toHaveValue('8');
  await days.fill('30');
  await trees.getByRole('button', { name: 'Clear worktrees older than 30 days' }).click();
  await expect(trees.getByRole('group', { name: 'Confirm clear' })).toHaveCount(0);
  await expect(trees.getByRole('status')).toHaveText('Nothing was older than 30 days.');
  expect(existsSync(claudeTree)).toBe(true);

  await trees.getByRole('button', { name: 'Fewer days' }).click();
  await days.fill('7');
  await trees.getByRole('button', { name: 'Clear worktrees older than 7 days' }).click();
  await expect(trees.getByRole('group', { name: 'Confirm clear' })).toContainText(
    'Remove 1 worktree unused for 7 days or more?',
  );
  await trees.getByRole('button', { name: 'Remove' }).click();

  await expect(trees.getByRole('status')).toContainText('Removed 1 worktree');
  await expect(rows).toHaveCount(0);
  expect(existsSync(claudeTree)).toBe(false);
  expect(existsSync(ownTree)).toBe(true);
  expect(git('branch', '--list', 'worktree-agent-a1').toString()).toContain('worktree-agent-a1');
});

test("lists Claude's temp folders and deletes only the old ones", async () => {
  const temp = section('Claude temp files');
  await expect(temp.getByRole('listitem')).toHaveCount(2);
  await expectAbove(temp.getByRole('button', { name: /^Clear files older than/ }), temp.getByRole('listitem').first());
  await temp.getByRole('button', { name: 'Clear files older than 7 days' }).click();
  await temp.getByRole('button', { name: 'Remove' }).click();

  await expect(temp.getByRole('status')).toContainText('Removed 1 entry');
  await expect(temp.getByRole('listitem')).toHaveCount(1);
  expect(existsSync(join(claudeTmp, '-Users-me-git-web/old-session'))).toBe(false);
  expect(existsSync(join(claudeTmp, '-Users-me-git-web/new-session/out.txt'))).toBe(true);
});

test("shows Docker's reclaimable space and removes unused images after a confirm", async () => {
  const docker = section('Docker');
  await expect(docker).toContainText('Images');
  await expect(docker).toContainText('50.33GB (96%)');
  await docker.getByRole('button', { name: 'Remove unused images' }).click();
  expect(existsSync(dockerLog) ? readFileSync(dockerLog, 'utf8') : '').not.toContain('image prune');
  await docker.getByRole('group', { name: 'Confirm prune' }).getByRole('button', { name: 'Remove' }).click();

  await expect(docker.getByRole('status')).toHaveText('Docker freed 1.5GB.');
  expect(readFileSync(dockerLog, 'utf8')).toContain('image prune --all --force');
});

test('each section folds away under its title, and opens again', async () => {
  for (const name of ['Worktrees', 'Claude temp files', 'Docker']) {
    const region = section(name);
    const toggle = region.getByRole('button', { name, exact: true });
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(region.getByRole('button', { name: /^Clear|^Remove unused/ })).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  }
});
