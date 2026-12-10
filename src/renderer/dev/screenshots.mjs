// Serves the fake-mode renderer, drives it with headless Chromium and writes docs/screenshots/*.png.
// Headless only: no window opens and focus never moves. Usage: README.md in this folder.

import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const outDir = resolve(import.meta.dirname, '../../../docs/screenshots');
const only = new Set(globalThis.process?.argv.slice(2) ?? []);
const VIEWPORT = { width: 1440, height: 900 };

/** Each shot starts from a fresh load of the fake, so shots never depend on each other. */
const SHOTS = {
  intake: async () => {},
  'intake-expanded': async (page) => {
    await page.keyboard.press(' ');
  },
  'intake-bump-reason': async (page) => {
    await page.keyboard.press('j');
    await page.keyboard.press('u');
    await page.keyboard.type('Mira is blocked until I review it');
  },
  // Merge PR on a ticket In Review whose linked PR is approved: the row asks to confirm the merge.
  'intake-merge-pr-confirm': async (page) => {
    const row = page.getByRole('listitem', { name: 'Orders search fires a request on every keystroke' });
    await row.click({ position: { x: 12, y: 10 } });
    await row.getByRole('button', { name: 'Merge PR' }).click();
    await row.getByRole('group', { name: 'Confirm merge' }).waitFor();
  },
  'intake-hidden': async (page) => {
    await page.getByRole('button', { name: /Hidden/ }).click();
    await page.getByRole('list', { name: 'Hidden items' }).waitFor();
  },
  settings: async (page) => {
    await page.setViewportSize({ ...VIEWPORT, height: 2000 });
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('region', { name: 'Prerequisites' }).getByRole('listitem').first().waitFor();
  },
  // Start on a Jira ticket: the fake planner found a folder, and the row asks to confirm it.
  'intake-start-confirm': async (page) => {
    const row = page.getByRole('listitem', { name: 'Rate-limit the bulk export endpoint' });
    await row.click({ position: { x: 12, y: 10 } });
    await row.getByRole('button', { name: 'Start' }).click();
    await row.getByRole('group', { name: 'Confirm the folder' }).waitFor();
  },
  // Planning: a project started from an invented epic, its design link accepted, read once.
  planning: async (page) => {
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Planning' }).click();
    await page.getByRole('textbox', { name: 'Start link' }).fill('PLAT-482');
    await page.getByRole('button', { name: 'Look up' }).click();
    await page.getByRole('checkbox').first().check();
    await page.getByRole('button', { name: 'Create project' }).click();
    await page.getByRole('button', { name: 'Development, In Progress' }).waitFor();
    await page.getByRole('button', { name: 'Release, Not Started' }).click();
    await page.getByRole('menu', { name: 'Release state' }).waitFor();
  },
  // The "> " bar: the fake answers, and adds WEB-412 to Pinned.
  'intake-prompt-answer': async (page) => {
    await page.keyboard.press('/');
    await page.keyboard.type('what is top, and add the checkout double-submit ticket');
    await page.keyboard.press('Enter');
    await page.getByRole('region', { name: "Claude's answer" }).waitFor();
  },
};

/** Picks a theme the way the owner does: Settings, Appearance, then a card. */
async function pickTheme(page, theme) {
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: theme, exact: false }).click();
  await page.waitForFunction((id) => document.documentElement.dataset.theme === id, theme);
}

/** Every theme over both views. */
const THEME_VIEWS = {
  intake: async () => {},
  settings: async (page) => {
    await page.setViewportSize({ ...VIEWPORT, height: 1400 });
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('region', { name: 'Prerequisites' }).getByRole('listitem').first().waitFor();
  },
};
for (const theme of ['default', 'fantasy', 'future', 'orchid']) {
  for (const [view, arrange] of Object.entries(THEME_VIEWS)) {
    SHOTS[`themes/${theme}-${view}`] = async (page) => {
      await pickTheme(page, theme);
      await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Intake' }).click();
      await arrange(page);
      await page.evaluate(() => document.fonts.ready);
    };
  }
}

/** Selects a row by clicking its rank, clear of the title (which toggles details). */
const selectRow = (page, title) => page.getByRole('listitem', { name: title }).click({ position: { x: 12, y: 10 } });

/** A PR row's actions: the + menu, the merge confirm, a blocked Merge, approvers and Mark Ready, in two themes. */
const primaryOf = (page, title) =>
  page
    .getByRole('listitem', { name: title })
    .getByRole('group', { name: 'Primary action' })
    .getByRole('button')
    .first();
const MERGE_VIEWS = {
  menu: async (page) => {
    await selectRow(page, 'Add a retry budget to the webhook dispatcher');
    await page
      .getByRole('listitem', { name: 'Add a retry budget to the webhook dispatcher' })
      .getByRole('button', { name: 'More actions' })
      .click();
    await page.getByRole('menu', { name: 'More actions' }).waitFor();
  },
  confirm: async (page) => {
    await selectRow(page, 'Debounce the search box on the orders page');
    await page.keyboard.press('m');
    await page.getByRole('group', { name: 'Confirm merge' }).waitFor();
  },
  blocked: async (page) => {
    await selectRow(page, 'Bump the Terraform AWS provider to 6.x');
    await primaryOf(page, 'Bump the Terraform AWS provider to 6.x').hover();
    await page.getByRole('tooltip').waitFor();
  },
  ready: async (page) => {
    await selectRow(page, 'WEB-301: rate-limit the orders search endpoint');
    await primaryOf(page, 'WEB-301: rate-limit the orders search endpoint').click();
    await page.getByRole('group', { name: 'Confirm mark ready' }).waitFor();
  },
  approvers: async (page) => {
    await selectRow(page, 'Add a retry budget to the webhook dispatcher');
    await page.keyboard.press(' ');
  },
};
for (const theme of ['default', 'future']) {
  for (const [view, arrange] of Object.entries(MERGE_VIEWS)) {
    SHOTS[`merge/${theme}-${view}`] = async (page) => {
      await pickTheme(page, theme);
      await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Intake' }).click();
      await page.getByRole('list', { name: 'Intake items' }).waitFor();
      await arrange(page);
      await page.evaluate(() => document.fonts.ready);
    };
  }
}

/** Focus modes and the Support and On-Call settings, in the default and fantasy themes. */
const FOCUS_VIEWS = {
  intake: async (page) => {
    await page.setViewportSize({ ...VIEWPORT, height: 1400 });
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Intake' }).click();
    const focus = page.getByRole('group', { name: 'Focus' });
    await focus.getByRole('button', { name: 'Features' }).click();
    await focus.getByRole('button', { name: 'Support' }).click();
    await focus.getByRole('button', { name: 'On-Call' }).click();
    await page.getByRole('heading', { name: 'On-Call' }).waitFor();
    await page.getByRole('button', { name: 'Features', expanded: true }).click();
    await page.getByRole('button', { name: 'Features', expanded: false }).waitFor();
  },
  settings: async (page) => {
    await page.getByRole('region', { name: 'On-Call' }).scrollIntoViewIfNeeded();
    await page.getByRole('region', { name: 'GitHub' }).scrollIntoViewIfNeeded();
  },
};
for (const theme of ['default', 'fantasy']) {
  for (const [view, arrange] of Object.entries(FOCUS_VIEWS)) {
    SHOTS[`focus/${theme}-${view}`] = async (page) => {
      await pickTheme(page, theme);
      await arrange(page);
      await page.evaluate(() => document.fonts.ready);
    };
  }
}

const server = await createServer({
  configFile: resolve(import.meta.dirname, 'vite.config.mjs'),
  server: { port: 5198, strictPort: false },
  logLevel: 'warn',
});
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ headless: true });

try {
  for (const dir of ['themes', 'merge', 'focus']) mkdirSync(resolve(outDir, dir), { recursive: true });
  const page = await browser.newPage({ viewport: VIEWPORT });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  for (const [name, arrange] of Object.entries(SHOTS)) {
    if (only.size > 0 && ![...only].some((prefix) => name.startsWith(prefix))) continue;
    await page.setViewportSize(VIEWPORT);
    await page.goto(url);
    await page.getByRole('list', { name: 'Intake items' }).waitFor();
    await arrange(page);
    // Park the pointer in the bottom corner so hover-only hints stay out of the shot.
    const { width, height } = page.viewportSize();
    await page.mouse.move(width - 20, height - 20);
    await page.waitForTimeout(150);
    await page.screenshot({ path: resolve(outDir, `${name}.png`) });
    console.log(`wrote docs/screenshots/${name}.png`);
  }
  if (errors.length > 0) throw new Error(`page errors:\n${errors.join('\n')}`);
} finally {
  await browser.close();
  await server.close();
}
