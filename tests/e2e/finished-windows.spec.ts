// Workspace Maintenance lists the tabs and Spaces still open on finished work, and closes them one at a time or all at
// once. Seeded Workspace Spaces, and a fake herdr-app on PATH; background mode records Herdr's close, never runs it.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import Database from 'better-sqlite3';
import { item, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const DONE = 'Fix the login timeout';
const WORKING = 'Show the order total';
const PARKED = 'Trim the export columns';

let scratch: string;
let userData: string;
let app: ElectronApplication;
let page: Page;

const herdrListing = {
  spaces: [
    { id: 'sp-old', name: 'QA PLAT-9', tabs: [{ terminals: [{ terminal: 't1', app: 'claude-code' }] }] },
    { id: 'sp-mine', name: 'sagelight-ide', tabs: [{ terminals: [{ terminal: 't2', app: 'claude-code' }] }] },
  ],
};

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'sagelight-finished-windows-e2e-'));
  userData = join(scratch, 'profile');
  const bin = join(scratch, 'bin');
  for (const dir of [userData, bin, join(userData, 'workspace')]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(bin, 'herdr-app'), `#!/bin/sh\necho '${JSON.stringify(herdrListing)}'\n`, { mode: 0o755 });
  seedIntake(join(userData, 'sagelight.db'), [
    item('jira', 'PLAT-1', DONE, 'PLAT', { key: 'PLAT-1', status: 'Done' }),
    item('jira', 'PLAT-2', WORKING, 'PLAT', { key: 'PLAT-2', status: 'In Progress' }),
    item('jira', 'PLAT-3', PARKED, 'PLAT', { key: 'PLAT-3', status: 'In Progress' }),
  ]);
  // The owner parked PLAT-3.
  const db = new Database(join(userData, 'sagelight.db'));
  db.prepare(
    "INSERT INTO item_state (item_id, state, at, fingerprint) VALUES ('jira:PLAT-3', 'parked', ?, 'PLAT-3')",
  ).run('2026-12-08T09:00:00.000Z');
  db.close();
  const space = (id: string, name: string) => ({ id, name, folder: scratch, sessionId: `${id}-session` });
  writeFileSync(
    join(userData, 'workspace', 'spaces.json'),
    JSON.stringify([space('ws-1', 'PLAT-1'), space('ws-2', 'PLAT-2'), space('ws-3', 'PLAT-3')]),
  );
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({ settings: { autoRefresh: { free: null, claude: null }, terminalApp: 'native' } }),
  );
  app = await electron.launch({
    args: [root],
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, SAGELIGHT_USER_DATA: userData },
  });
  page = await app.firstWindow();
  await page.getByRole('listitem', { name: DONE }).waitFor();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

const herdrCloses = () => {
  const file = join(userData, 'desktop-calls.jsonl');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as { type: string; file?: string; args?: string[] })
    .filter((call) => call.file === 'herdr-app' && call.args?.[1] === 'space.close')
    .map((call) => call.args?.[2]);
};

test('lists windows on finished work, closes one, then the rest at once', async () => {
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('button', { name: 'Workspace Maintenance' })
    .click();
  const section = page.getByRole('region', { name: 'Finished work still open' });
  const list = section.getByRole('list', { name: 'Finished windows' });
  const titles = () =>
    list.getByRole('listitem').evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label')));

  await expect.poll(titles).toEqual(['QA PLAT-9', 'PLAT-1', 'PLAT-3']);
  await expect(list.getByRole('listitem', { name: 'PLAT-1' })).toContainText(`${DONE} · Done · Workspace`);
  await expect(list.getByRole('listitem', { name: 'PLAT-3' })).toContainText('Parked');
  await expect(list.getByRole('listitem', { name: 'QA PLAT-9' })).toContainText('No longer in Intake · Herdr');

  await section.getByRole('button', { name: 'Close PLAT-1' }).click();
  await expect(section.getByRole('status')).toHaveText('Closed 1 window.');
  await expect.poll(titles).toEqual(['QA PLAT-9', 'PLAT-3']);

  await section.getByRole('button', { name: 'Close all 2' }).click();
  await section.getByRole('group', { name: 'Confirm close all' }).getByRole('button', { name: 'Close' }).click();
  await expect(section.getByRole('status')).toHaveText('Closed 2 windows.');
  expect(herdrCloses()).toEqual(['{"id":"sp-old","confirmed":true}']);

  // The Workspace keeps only the Space on work under way.
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('button', { name: 'Workspace', exact: true })
    .click();
  await expect(page.getByRole('list', { name: 'Spaces' }).getByRole('listitem')).toHaveText([/PLAT-2/]);
});
