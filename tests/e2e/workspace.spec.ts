// The native Workspace, end to end with a throwaway profile. Start opens Claude in a Sagelight Space instead of iTerm or
// Herdr. This spec's own fake `claude` runs in a real terminal and fires the hooks Sagelight hands it through
// `--settings`, so the agent state moves as Claude's would: idle at start, working on a prompt, done when it answers.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const TICKET = 'Fix the login timeout on the parent portal';
const OTHER = 'Show the order total on the receipt';

/**
 * Prints its arguments, fires SessionStart, then answers each line it reads between UserPromptSubmit and Stop. "ask me"
 * waits on the owner instead: Notification, no Stop; "work forever" never stops; "answer later" stops two seconds on.
 */
const FAKE_CLAUDE = `#!/usr/bin/env node
const { execSync } = require('node:child_process');
const readline = require('node:readline');
const args = process.argv.slice(2);
const at = args.indexOf('--settings');
const settings = JSON.parse(args[at + 1]);
const fire = (event) => {
  for (const group of settings.hooks[event] ?? [])
    for (const hook of group.hooks)
      execSync(hook.command, { input: JSON.stringify({ hook_event_name: event }), shell: '/bin/sh' });
};
console.log('fake-claude ' + args.filter((_, i) => i !== at && i !== at + 1).join(' '));
fire('SessionStart');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  fire('UserPromptSubmit');
  if (line === 'work forever') {
    console.log('working on it');
    return;
  }
  if (line === 'answer later') {
    console.log('on it');
    setTimeout(() => {
      console.log('answered');
      fire('Stop');
    }, 2000);
    return;
  }
  if (line === 'ask me') {
    console.log('may I?');
    fire('Notification');
    return;
  }
  console.log('you said ' + line);
  fire('Stop');
});
`;

let scratch: string;
let userData: string;
let platform: string;
let bin: string;
let app: ElectronApplication;
let page: Page;

const row = (title: string) => page.getByRole('listitem', { name: title });
const tab = (name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true });
const spaces = () => page.getByRole('list', { name: 'Spaces' });
const space = (name: string) => spaces().getByRole('listitem').filter({ hasText: name });
const terminal = (name: string) => page.getByRole('region', { name: `Terminal ${name}` });

async function launch() {
  app = await electron.launch({
    args: [root],
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, SAGELIGHT_USER_DATA: userData },
  });
  page = await app.firstWindow();
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'sagelight-workspace-e2e-')));
  userData = join(scratch, 'profile');
  platform = join(scratch, 'platform');
  bin = join(scratch, 'bin');
  for (const dir of [userData, platform, bin]) mkdirSync(dir);
  writeFileSync(join(bin, 'claude'), FAKE_CLAUDE, { mode: 0o755 });
  seedIntake(join(userData, 'sagelight.db'), [
    item('jira', 'PLAT-482', TICKET, 'PLAT'),
    item('jira', 'PLAT-500', OTHER, 'PLAT'),
  ]);
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({
      settings: {
        autoRefresh: { free: null, claude: null },
        workspaceMap: { PLAT: platform },
        terminalApp: 'native',
        pet: 'slime',
      },
    }),
  );
  await launch();
  await row(TICKET).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('Start opens Claude in a Workspace Space named for the ticket, and its hooks move the agent state', async () => {
  await expect(tab('Workspace')).toBeVisible();
  await row(TICKET).click({ position: { x: 12, y: 10 } });
  await row(TICKET).getByRole('button', { name: 'Start' }).click();
  await row(TICKET).getByRole('group', { name: 'Confirm the folder' }).getByRole('button', { name: 'Yes' }).click();

  // The window moves to the Workspace, on the new Space.
  await expect(tab('Workspace')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { level: 1, name: 'Workspace' })).toBeVisible();
  await expect(space('PLAT-482')).toHaveAttribute('aria-current', 'true');
  await expect(terminal('Claude')).toContainText('fake-claude --session-id');
  await expect(space('PLAT-482')).toContainText('Idle');

  await terminal('Claude').click();
  await page.keyboard.type('hello there');
  await page.keyboard.press('Enter');
  await expect(terminal('Claude')).toContainText('you said hello there');
  await expect(space('PLAT-482')).toContainText('Done');
});

test('the Workspace tab glows while Claude waits on the owner, and stops once it is answered', async () => {
  await expect(tab('Workspace')).not.toHaveAttribute('data-needs-you');
  await terminal('Claude').click();
  await page.keyboard.type('ask me');
  await page.keyboard.press('Enter');
  await expect(space('PLAT-482')).toContainText('Needs you');
  await expect(tab('Workspace')).toHaveAttribute('data-needs-you', '');

  await page.keyboard.type('yes');
  await page.keyboard.press('Enter');
  await expect(space('PLAT-482')).toContainText('Done');
  await expect(tab('Workspace')).not.toHaveAttribute('data-needs-you');
  await expect(tab('Workspace')).not.toHaveAttribute('data-finished');
});

test('the Workspace tab glows green when Claude finishes out of sight, until the owner looks', async () => {
  await terminal('Claude').click();
  await page.keyboard.type('answer later');
  await page.keyboard.press('Enter');
  await expect(space('PLAT-482')).toContainText('Working');
  await tab('Intake').click();
  await expect(tab('Workspace')).toHaveAttribute('data-finished', '');
  await expect(tab('Workspace')).toHaveAttribute('title', /Claude finished/);

  await tab('Workspace').click();
  await expect(tab('Workspace')).not.toHaveAttribute('data-finished');
  await tab('Intake').click();
  await expect(tab('Workspace')).not.toHaveAttribute('data-finished');
  await tab('Workspace').click();
});

test('the corner pet plays while Claude works, and idles again once it answers', async () => {
  const pet = page.getByRole('complementary', { name: 'Pet' }).getByRole('button');
  await expect(pet).toHaveAccessibleName('Slime · idle');
  await terminal('Claude').click();
  await page.keyboard.type('answer later');
  await page.keyboard.press('Enter');

  await expect(pet).toHaveAccessibleName('Slime · 1 agent working');
  await expect(pet).toHaveAttribute('data-pose', 'play');
  await expect(space('PLAT-482')).toContainText('Done');
  await expect(pet).toHaveAccessibleName('Slime · idle');
  await expect(pet).toHaveAttribute('data-pose', 'idle');
});

test('Workspace chimes when Claude finishes or needs you, and stays quiet once Settings turns the chime off', async () => {
  const chimes = () =>
    existsSync(join(userData, 'desktop-calls.jsonl'))
      ? readFileSync(join(userData, 'desktop-calls.jsonl'), 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line) as { type: string; kind?: string })
          .filter((call) => call.type === 'chime')
          .map((call) => call.kind)
      : [];
  const before = chimes().length;
  await terminal('Claude').click();
  await page.keyboard.type('ask me');
  await page.keyboard.press('Enter');
  await expect(space('PLAT-482')).toContainText('Needs you');
  await expect.poll(() => chimes().slice(before)).toEqual(['waiting']);
  await page.keyboard.type('yes');
  await page.keyboard.press('Enter');
  await expect(space('PLAT-482')).toContainText('Done');
  await expect.poll(() => chimes().slice(before)).toEqual(['waiting', 'done']);

  await tab('Settings').click();
  await page.getByRole('switch', { name: 'Chime when Claude finishes or needs you' }).click();
  await expect(page.getByRole('switch', { name: 'Chime when Claude finishes or needs you' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await tab('Workspace').click();
  await terminal('Claude').click();
  await page.keyboard.type('quiet please');
  await page.keyboard.press('Enter');
  await expect(terminal('Claude')).toContainText('you said quiet please');
  await expect(space('PLAT-482')).toContainText('Done');
  expect(chimes().slice(before)).toEqual(['waiting', 'done']);
});

test('+ Terminal opens a shell in the Space folder beside Claude', async () => {
  await page.getByRole('button', { name: '+ Terminal' }).click();
  await expect(page.getByRole('tab', { name: 'Terminal 1' })).toHaveAttribute('aria-selected', 'true');
  await terminal('Terminal 1').click();
  await page.keyboard.type('pwd; echo sum-$((40 + 2))');
  await page.keyboard.press('Enter');
  await expect(terminal('Terminal 1')).toContainText('sum-42');
  await expect(terminal('Terminal 1')).toContainText(platform);

  // Shift+Enter sends ESC then Enter, Claude Code's new line; cat -v shows the ESC as ^[. A plain Enter sends none.
  await page.keyboard.type('cat -v');
  await page.keyboard.press('Enter');
  await page.keyboard.type('plain');
  await page.keyboard.press('Enter');
  await page.keyboard.type('shifted');
  await page.keyboard.press('Shift+Enter');
  await expect(terminal('Terminal 1')).toContainText('shifted^[');
  await expect(terminal('Terminal 1')).not.toContainText('plain^[');
  await page.keyboard.press('Control+C');

  // Cmd+click (Ctrl+click off macOS) opens a link in the browser: a plain URL, and one the program marks (OSC 8). A plain
  // click opens nothing.
  const opened = () =>
    existsSync(join(userData, 'desktop-calls.jsonl'))
      ? readFileSync(join(userData, 'desktop-calls.jsonl'), 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line) as { type: string; url?: string })
          .filter((call) => call.type === 'openExternal')
          .map((call) => call.url)
      : [];
  await page.keyboard.type(
    "clear; echo https://example.com/plain-link; printf '\\e]8;;https://example.com/osc-link\\e\\\\marked-link\\e]8;;\\e\\\\\\n'",
  );
  await page.keyboard.press('Enter');
  // xterm's screen layer takes the clicks, so these click at the line's place rather than on it.
  const line = (text: string) =>
    terminal('Terminal 1').locator('.xterm-rows > div', { hasText: new RegExp(`^\\s*${text}\\s*$`) });
  await expect(line('marked-link')).toBeVisible();
  await line('https://example.com/plain-link').click({ position: { x: 30, y: 5 }, force: true });
  await line('marked-link').click({ position: { x: 30, y: 5 }, force: true });
  expect(opened()).toEqual([]);
  for (const [text, url] of [
    ['https://example.com/plain-link', 'https://example.com/plain-link'],
    ['marked-link', 'https://example.com/osc-link'],
  ] as const) {
    // xterm finds the link under the pointer as it moves, so hover first, then click until it has found it.
    await line(text).hover({ position: { x: 30, y: 5 }, force: true });
    await expect(async () => {
      await line(text).click({ position: { x: 30, y: 5 }, modifiers: ['ControlOrMeta'], force: true });
      expect(opened()).toContain(url);
    }).toPass({ timeout: 5000 });
  }

  // Back on Claude, its output is still there.
  await page.getByRole('tab', { name: 'Claude' }).click();
  await expect(terminal('Claude')).toContainText('you said hello there');
});

test('after a restart, a Claude cut off mid-work reopens on its own with --resume and is told to continue', async () => {
  await terminal('Claude').click();
  await page.keyboard.type('work forever');
  await page.keyboard.press('Enter');
  await expect(space('PLAT-482')).toContainText('Working');

  await app.close();
  await launch();
  await tab('Workspace').click();
  await space('PLAT-482').click();
  await expect(terminal('Claude')).toContainText('fake-claude --resume');
  await expect(terminal('Claude')).toContainText('-- Please continue.');
  await expect(space('PLAT-482')).toContainText('Idle');

  // Intake's Resume finds the Space too.
  await tab('Intake').click();
  await row(TICKET).click({ position: { x: 12, y: 10 } });
  await expect(row(TICKET).getByRole('button', { name: 'Resume' })).toBeVisible();
  await row(TICKET).getByRole('button', { name: 'Resume' }).click();
  await expect(tab('Workspace')).toHaveAttribute('aria-current', 'page');
  await expect(space('PLAT-482')).toHaveAttribute('aria-current', 'true');
});

test('Close Space ends its terminals and forgets it', async () => {
  await page.getByRole('button', { name: 'Close Space' }).click();
  // Claude runs, so closing asks first.
  await page.getByRole('group', { name: 'Confirm close' }).getByRole('button', { name: 'End and close' }).click();
  await expect(spaces().getByRole('listitem')).toHaveCount(0);
  await expect(page.getByText('Start an item with Workspace as the terminal app')).toBeVisible();
});

test('Start with Herdr on the + opens that one ticket in Herdr, and Workspace stays the default', async () => {
  await tab('Intake').click();
  await row(OTHER).click({ position: { x: 12, y: 10 } });
  await row(OTHER).getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /^Start with Herdr/ }).click();
  await row(OTHER).getByRole('group', { name: 'Confirm the folder' }).getByRole('button', { name: 'Yes' }).click();
  await expect(row(OTHER)).toContainText('in Herdr');

  // Background mode records the Herdr call instead of running it; nothing opened in the Workspace.
  const calls = readFileSync(join(userData, 'desktop-calls.jsonl'), 'utf8');
  expect(calls).toContain('space.new');
  expect(calls).toContain('PLAT-500');
  await tab('Workspace').click();
  await expect(spaces().getByRole('listitem')).toHaveCount(0);

  // Start itself still opens in the Workspace.
  await tab('Intake').click();
  await row(TICKET).click({ position: { x: 12, y: 10 } });
  await row(TICKET).getByRole('button', { name: 'Start' }).click();
  await row(TICKET).getByRole('group', { name: 'Confirm the folder' }).getByRole('button', { name: 'Yes' }).click();
  await expect(tab('Workspace')).toHaveAttribute('aria-current', 'page');
  expect(existsSync(join(userData, 'workspace', 'spaces.json'))).toBe(true);
});
