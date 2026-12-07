import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionStatus, TerminalEvent, TerminalSession } from '../../src/shared/domain';

const root = join(import.meta.dirname, '..', '..');

const isTerminalWindow = (page: Page) => new URL(page.url()).searchParams.get('view') === 'terminal';

/** Shows the terminal window, as the top bar's Terminal button does, and returns its page. */
async function openTerminalWindow(app: ElectronApplication): Promise<Page> {
  const main = await app.firstWindow();
  await main.evaluate(() => window.sagelight.terminals.showWindow());
  await expect.poll(() => app.windows().some(isTerminalWindow)).toBe(true);
  return app.windows().find(isTerminalWindow)!;
}

test.describe('shell sessions', () => {
  let app: ElectronApplication;
  let userData: string;
  let home: string;

  /** A copy an older Sagelight seeded into the app data folder. The app must leave it alone and never run it. */
  const OLD_COPY = '---\nname: prioritizer\ndescription: An old copy.\nmodel: claude-old-copy\n---\nOld prompt.\n';

  test.beforeAll(async () => {
    userData = mkdtempSync(join(tmpdir(), 'sagelight-e2e-'));
    home = mkdtempSync(join(tmpdir(), 'sagelight-e2e-home-'));
    mkdirSync(join(userData, 'agents'));
    writeFileSync(join(userData, 'agents', 'prioritizer.md'), OLD_COPY);
    // A bare shell and an empty HOME: the owner's login profile must never run in a test (it can start logins).
    app = await electron.launch({
      args: [root],
      env: { ...process.env, SAGELIGHT_USER_DATA: userData, SHELL: '/bin/sh', HOME: home },
    });
  });

  test.afterAll(async () => {
    await app.close();
    rmSync(userData, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  test('a shell tab runs commands, shows its status, and closes', async () => {
    const page = await openTerminalWindow(app);

    await page.getByRole('button', { name: 'New terminal' }).click();
    await page.getByRole('menuitem', { name: 'Shell', exact: true }).click();

    const terminal = page.locator('[data-terminal]');
    await expect(terminal).toHaveCount(1);
    // The tab is named after $SHELL, /bin/sh here; its tooltip and dot carry the session's status.
    const tab = page.locator('[aria-label="Terminal tabs"]').getByRole('button', { name: 'sh', exact: true });
    await expect(tab).toHaveAttribute('aria-current', 'true');
    await expect(tab).toHaveAttribute('title', 'working');
    await expect(tab.locator('[data-status]')).toHaveAttribute('data-status', 'working');

    await terminal.locator('.xterm-helper-textarea').pressSequentially('echo sagelight-ok');
    await terminal.locator('.xterm-helper-textarea').press('Enter');
    // The command line also contains the text, so wait for the output row that holds only it.
    await expect(terminal.locator('.xterm-rows > div').filter({ hasText: /^\s*sagelight-ok\s*$/ })).toHaveCount(1);

    await page.getByRole('button', { name: 'Close sh' }).click();

    await expect(terminal).toHaveCount(0);
    await expect(page.getByText('No terminals. Start one with +.')).toBeVisible();
  });

  test('an agent profile runs the file in resources/agents and leaves the app data copy alone', async () => {
    const page = await openTerminalWindow(app);

    const session = await page.evaluate(() =>
      window.sagelight.terminals.spawn({ profile: { kind: 'claude', agent: 'prioritizer' }, cols: 120, rows: 30 }),
    );

    // playwright.config.ts puts a fake `claude` first on PATH; it echoes its arguments. The inline JSON is long and
    // scrolls its start out of view, so assert on its tail.
    const terminal = page.locator(`[data-terminal="${session.id}"]`);
    await expect(terminal).toContainText('"model":"claude-opus-5-5"}} --agent prioritizer');
    await expect(terminal).not.toContainText('claude-old-copy');
    expect(readdirSync(join(userData, 'agents'))).toEqual(['prioritizer.md']);
    expect(readFileSync(join(userData, 'agents', 'prioritizer.md'), 'utf8')).toBe(OLD_COPY);

    await page.getByRole('button', { name: `Close ${session.title}` }).click();
    await expect(terminal).toHaveCount(0);
  });
});

// Real Claude, a few cents on Haiku: SAGELIGHT_LIVE_CLAUDE=1 npx playwright test terminals -g "live Claude"
test.describe('live Claude', () => {
  test.skip(process.env.SAGELIGHT_LIVE_CLAUDE !== '1', 'costs a few cents; set SAGELIGHT_LIVE_CLAUDE=1');
  test.setTimeout(300_000);

  // Vars that mark "inside a Claude Code session": present when this suite runs from one, never for the owner.
  const PARENT_SESSION_ENV = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CODE_.*)$/;

  type Seen = { at: string; status: SessionStatus; claudeSessionId: string | null };

  async function statuses(page: Page, id: string): Promise<Seen[]> {
    return page.evaluate((target) => (window as unknown as { seen: Record<string, Seen[]> }).seen[target] ?? [], id);
  }

  /** Waits for a stop with `outcome`, accepting Claude's folder-trust prompt if it shows. */
  async function waitForStop(page: Page, session: TerminalSession, outcome: string): Promise<Seen> {
    const terminal = page.locator(`[data-terminal="${session.id}"]`);
    let lastTrustKeys = 0;
    const diagnose = async (error: unknown) => {
      const screen = await terminal.locator('.xterm-rows').innerText();
      const seen = JSON.stringify(await statuses(page, session.id));
      throw new Error(`${String(error)}\n--- terminal ---\n${screen}\n--- statuses ---\n${seen}`);
    };
    await expect
      .poll(
        async () => {
          // The prompt defaults to "No, exit". Its keys can land before the TUI listens, so retry while it shows.
          const screen = await terminal.locator('.xterm-rows').innerText();
          if (screen.includes('Yes, I trust this folder') && Date.now() - lastTrustKeys > 3000) {
            lastTrustKeys = Date.now();
            const input = terminal.locator('.xterm-helper-textarea');
            await input.press('ArrowDown');
            await input.press('Enter');
          }
          const last = (await statuses(page, session.id)).at(-1)?.status;
          return last?.state === 'stopped' ? last.outcome : null;
        },
        { timeout: 120_000, intervals: [1000] },
      )
      .toBe(outcome)
      .catch(diagnose);
    return (await statuses(page, session.id)).at(-1)!;
  }

  async function prompt(page: Page, session: TerminalSession, text: string): Promise<void> {
    const input = page.locator(`[data-terminal="${session.id}"] .xterm-helper-textarea`);
    await input.pressSequentially(text);
    await page.waitForTimeout(300);
    await input.press('Enter');
  }

  test('hooks drive status and alerts fire', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'sagelight-live-'));
    const work = realpathSync(mkdtempSync(join(tmpdir(), 'sagelight-live-work-')));
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !PARENT_SESSION_ENV.test(key)));
    const app = await electron.launch({
      args: [root],
      env: {
        ...env,
        // The live spec needs the real claude and its login; playwright.config.ts sandboxes the rest.
        PATH: process.env.SAGELIGHT_REAL_PATH ?? '',
        HOME: process.env.SAGELIGHT_REAL_HOME ?? '',
        SAGELIGHT_USER_DATA: userData,
        ANTHROPIC_MODEL: 'haiku',
      },
    });
    try {
      const page = await openTerminalWindow(app);
      await page.evaluate(() => {
        const seen: Record<string, Seen[]> = {};
        (window as unknown as { seen: typeof seen }).seen = seen;
        window.sagelight.terminals.onEvent((event: TerminalEvent) => {
          if (event.type !== 'status') return;
          (seen[event.id] ??= []).push({
            at: new Date().toISOString(),
            status: event.status,
            claudeSessionId: event.claudeSessionId,
          });
        });
      });

      // Turn 1: the bar's prompt, passed as one argv element.
      const session = await page.evaluate(
        (cwd) =>
          window.sagelight.terminals.spawn({
            profile: { kind: 'claude', prompt: 'Reply with exactly: done: hello' },
            cwd,
            cols: 120,
            rows: 40,
          }),
        work,
      );
      expect(session.status).toEqual({ state: 'working' });
      const done = await waitForStop(page, session, 'done');
      expect(done.status).toEqual({ state: 'stopped', outcome: 'done', line: 'done: hello' });
      const claudeSessionId = done.claudeSessionId!;
      expect(claudeSessionId).toMatch(/^[0-9a-f-]{36}$/);

      // Turn 2: a decision, which the badge counts.
      await prompt(page, session, 'Reply with exactly: needs-decision: pick a or b');
      await waitForStop(page, session, 'needs-decision');
      const firstRun = await statuses(page, session.id);

      await page.getByRole('button', { name: 'Close claude' }).click();
      await expect(page.locator('[data-terminal]')).toHaveCount(0);

      const callsFile = join(userData, 'desktop-calls.jsonl');
      const calls = existsSync(callsFile)
        ? readFileSync(callsFile, 'utf8')
            .trimEnd()
            .split('\n')
            .map((line) => JSON.parse(line) as object)
        : [];
      expect(calls).toContainEqual({ type: 'notify', title: 'claude', body: 'done: hello' });
      expect(calls).toContainEqual({ type: 'notify', title: 'claude', body: 'needs-decision: pick a or b' });
      expect(calls).toContainEqual({ type: 'badge', count: 1 });
      expect(calls).toContainEqual({ type: 'badge', count: 0 });

      console.log(JSON.stringify({ claudeSessionId, firstRun, desktopCalls: calls }, null, 2));
    } finally {
      await app.close();
      rmSync(userData, { recursive: true, force: true });
      rmSync(work, { recursive: true, force: true });
    }
  });
});
