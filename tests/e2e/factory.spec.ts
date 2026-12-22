// The Factory tab: the owner's work items as pets and packages in the five areas of the team's flow. Intake is seeded
// with tickets at several steps and two Slack messages, one the owner added; auto-refresh is off, so it stays as seeded.
// Herdr is the worker app, through the sandbox's fake, and PLAT has a saved folder, so Start asks to confirm it.

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SLACK_SHOWN } from '../../src/shared/domain';
import { item, seedAdded, seedIntake } from './seed';

const root = join(import.meta.dirname, '..', '..');
const BACKLOG = 'Queue the CSV export';
const MINE = 'Show the order total on the receipt';
const THEIRS = 'Retry the webhook on a 502';
const SHIPPED = 'Cache the price list';
const ADDED = 'Sam: the deploy checklist you asked about';
const OTHER = 'Lee: does anyone know why the nightly export failed?';

let scratch: string;
let userData: string;
let home: string;
let platform: string;
let app: ElectronApplication;
let page: Page;

const ticket = (key: string, title: string, status: string, metadata: Record<string, string | null> = {}) =>
  item('jira', key, title, 'PLAT', { key, status, assignment: 'assigned', assignedTo: null, ...metadata });
const floor = () => page.getByRole('figure', { name: 'Factory floor' });
const area = (name: string) => floor().getByRole('group', { name });
const task = (name: string) => floor().getByRole('button', { name, exact: true });
const actionsOf = (name: string) => page.getByRole('menu', { name: `Actions for ${name}` });
const row = (title: string) => page.getByRole('listitem', { name: title });
const tab = (name: string) => page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name });

async function launch(): Promise<void> {
  app = await electron.launch({
    args: [root],
    env: { ...process.env, HOME: home, SAGELIGHT_USER_DATA: userData, SAGELIGHT_FAKE_HERDR_LS: join(scratch, 'ls') },
  });
  page = await app.firstWindow();
}

/** Opens the Factory, with nothing open on it. */
async function openFactory(): Promise<void> {
  await tab('Factory').click();
  await expect(floor()).toBeVisible();
  await page.keyboard.press('Escape');
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'sagelight-factory-e2e-')));
  userData = join(scratch, 'profile');
  // Its own HOME, with no repos, so Start falls back to the folder saved for PLAT.
  home = join(scratch, 'home');
  platform = join(scratch, 'platform');
  for (const dir of [userData, home, platform]) mkdirSync(dir);
  const db = join(userData, 'sagelight.db');
  seedIntake(db, [
    ticket('PLAT-1', BACKLOG, 'Backlog', { assignment: 'unassigned' }),
    ticket('PLAT-2', MINE, 'In Progress'),
    ticket('PLAT-3', THEIRS, 'In QA', { assignedTo: 'Dana Reyes' }),
    ticket('PLAT-4', SHIPPED, 'Done'),
    item('slack', 'C1-1765100000.0001', OTHER, null),
  ]);
  seedAdded(db, [item('slack', 'C2-1765100000.0004', ADDED, null)]);
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({
      settings: {
        setupDone: true,
        autoRefresh: { free: null, claude: null },
        terminalApp: 'herdr',
        workspaceMap: { PLAT: platform },
      },
    }),
  );
  await launch();
  await openFactory();
});

test.afterAll(async () => {
  await app?.close();
  rmSync(scratch, { recursive: true, force: true });
});

test('the Factory shows the five areas of the flow, spread round the floor rather than in a row', async () => {
  await expect(page.getByRole('heading', { level: 1, name: 'Factory' })).toBeVisible();
  const tops: number[] = [];
  for (const name of ['Awaiting Development', 'In Development', 'In QA', 'In Review', 'Shipped']) {
    await expect(area(name)).toBeVisible();
    tops.push((await area(name).boundingBox())!.y);
  }
  expect(Math.max(...tops) - Math.min(...tops)).toBeGreaterThan(200);
});

test('work nobody picked up is a package in Awaiting Development, and shipped work a package in Shipped', async () => {
  await expect(
    area('Awaiting Development').getByRole('button', { name: `PLAT-1: ${BACKLOG}, not picked up yet` }),
  ).toBeVisible();
  await expect(area('Shipped').getByRole('button', { name: `PLAT-4: ${SHIPPED}, shipped` })).toBeVisible();
});

test("the owner's own ticket is a pet idling in In Development, and one someone else holds waits in In QA", async () => {
  await expect(area('In Development').getByRole('button', { name: `PLAT-2: ${MINE}, idle` })).toBeVisible();
  await expect(area('In QA').getByRole('button', { name: `PLAT-3: ${THEIRS}, waiting on someone else` })).toBeVisible();
  // A pet wears its task's hue in every fill and outline: four paints of that one hue, and ink.
  const paints = await task(`PLAT-2: ${MINE}, idle`)
    .locator('[fill], [stroke]')
    .evaluateAll((shapes) => [
      ...new Set(shapes.flatMap((shape) => [shape.getAttribute('fill'), shape.getAttribute('stroke')])),
    ]);
  const painted = paints.filter((paint): paint is string => paint !== null && paint !== 'none');
  const hue = painted.map((paint) => /^hsl\((\d+) 70% 62%\)$/.exec(paint)?.[1]).find(Boolean);
  expect(hue).toBeDefined();
  expect(painted).toHaveLength(5);
  for (const paint of painted) expect(paint).toMatch(new RegExp(`^(#111111|hsl\\(${hue} \\d+% \\d+%\\))$`));
});

test('a Slack message the owner added is a pet in In Development; any other is a package awaiting, while Slack is on', async () => {
  await expect(area('In Development').getByRole('button', { name: `Slack: ${ADDED}, idle` })).toBeVisible();
  // While Slack is off, Intake hides the messages the owner did not add, and so does the Factory.
  const other = area('Awaiting Development').getByRole('button', { name: `Slack: ${OTHER}, not picked up yet` });
  if (SLACK_SHOWN) await expect(other).toBeVisible();
  else await expect(other).toHaveCount(0);
});

test('hovering a pet shows at once its key, its status in Jira, its title and what it is doing', async () => {
  await task(`PLAT-3: ${THEIRS}, waiting on someone else`).hover();
  const card = page.getByRole('tooltip');
  await expect(card).toBeVisible({ timeout: 300 });
  await expect(card).toContainText('PLAT-3');
  await expect(card).toContainText('In QA');
  await expect(card).toContainText(THEIRS);
  await expect(card).toContainText(/waiting on someone else/i);
});

test('moving from one pet onto another that overlaps it, as a walking pet does, swaps their cards', async () => {
  const mine = task(`PLAT-2: ${MINE}, idle`);
  const added = task(`Slack: ${ADDED}, idle`);
  // Stand the Slack message's pet over half of PLAT-2's, as a pet walking past does.
  const box = (await mine.boundingBox())!;
  const before = await added.evaluate(
    (button, { x, y }) => {
      const spot = button.closest<HTMLElement>('.absolute')!;
      const { left, top, zIndex } = spot.style;
      const at = spot.getBoundingClientRect();
      spot.style.left = `${parseFloat(left) + x - at.left}px`;
      spot.style.top = `${parseFloat(top) + y - at.top}px`;
      spot.style.zIndex = '30';
      return { left, top, zIndex };
    },
    { x: box.x + box.width / 2, y: box.y },
  );

  await page.mouse.move(box.x + 4, box.y + box.height / 2);
  await expect(page.getByRole('tooltip')).toContainText(MINE);
  // Onto the other pet, still inside PLAT-2's box.
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2);
  await expect(page.getByRole('tooltip')).toHaveCount(1);
  await expect(page.getByRole('tooltip')).toContainText(ADDED);
  await page.mouse.move(0, box.y + box.height / 2);
  await added.evaluate((button, style) => {
    Object.assign(button.closest<HTMLElement>('.absolute')!.style, style);
  }, before);
});

test("clicking a pet offers its Intake row's actions, and Show in Intake selects that row", async () => {
  await openFactory();
  await task(`PLAT-2: ${MINE}, idle`).click();
  const factory = await actionsOf('PLAT-2').getByRole('menuitem').allInnerTexts();
  expect(factory.at(-1)).toMatch(/^Show in Intake/);
  // The pet's card makes way for its actions.
  await expect(page.getByRole('tooltip')).toHaveCount(0);

  await actionsOf('PLAT-2')
    .getByRole('menuitem', { name: /^Show in Intake/ })
    .click();
  await expect(row(MINE)).toHaveAttribute('aria-current', 'true');
  await expect(row(BACKLOG)).not.toHaveAttribute('aria-current', 'true');

  // The same actions, in the same order, as the row: its primary, then its +.
  const primary = await row(MINE)
    .getByRole('group', { name: 'Primary action' })
    .getByRole('button')
    .first()
    .innerText();
  await row(MINE).getByRole('button', { name: 'More actions' }).click();
  const more = await page.getByRole('menu', { name: 'More actions' }).getByRole('menuitem').allInnerTexts();
  await page.keyboard.press('Escape');
  expect(factory[0]!.startsWith(primary.trim())).toBe(true);
  expect(factory.slice(1, -1)).toEqual(more);
});

test("picking Start on the Backlog ticket's package asks to confirm its folder, and No drops it", async () => {
  await openFactory();
  await task(`PLAT-1: ${BACKLOG}, not picked up yet`).click();
  await actionsOf('PLAT-1')
    .getByRole('menuitem', { name: /^Start/ })
    .first()
    .click();

  const confirm = page.getByRole('group', { name: 'Confirm the folder' });
  await expect(confirm).toContainText(`Open Claude in ${platform}?`);
  await confirm.getByRole('button', { name: 'No' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(actionsOf('PLAT-1')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(actionsOf('PLAT-1')).toHaveCount(0);
});

test('dragging an area by its name moves it, the move survives a relaunch, and Reset layout puts it back', async () => {
  await openFactory();
  const name = area('In QA').getByTitle('Drag to move this area');
  const before = (await area('In QA').boundingBox())!;
  const grip = (await name.boundingBox())!;
  const start = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x - 150, start.y - 40, { steps: 8 });
  // The area moves with the pointer, its pet with it.
  const moving = (await area('In QA').boundingBox())!;
  expect(moving.x).toBeCloseTo(before.x - 150, -1);
  await page.mouse.move(start.x - 300, start.y - 80, { steps: 8 });
  await page.mouse.up();
  // Letting go opens nothing on the tasks it passed over.
  await expect(page.getByRole('menu')).toHaveCount(0);
  const after = (await area('In QA').boundingBox())!;
  expect(after.x).toBeCloseTo(before.x - 300, -1);
  expect(after.y).toBeCloseTo(before.y - 80, -1);

  await app.close();
  await launch();
  await openFactory();
  const reopened = (await area('In QA').boundingBox())!;
  expect(reopened.x).toBeCloseTo(after.x, 0);
  expect(reopened.y).toBeCloseTo(after.y, 0);

  await page.getByRole('button', { name: 'Reset layout' }).click();
  await expect.poll(async () => (await area('In QA').boundingBox())!.x).toBeCloseTo(before.x, 0);
  expect((await area('In QA').boundingBox())!.y).toBeCloseTo(before.y, 0);
  await expect(page.getByRole('button', { name: 'Reset layout' })).toBeDisabled();
});
