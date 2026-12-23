// The worker apps Start opens Claude in. Each takes the argv to run and the folder to run it in, and opens a new
// tab (iTerm) or Space (Herdr) for it. They manage the session from there; Sagelight only asks whether it is still
// open, so it can offer Resume, brings it to the front when the owner resumes, and in iTerm types a PR's message into
// it once Claude is ready for one.

import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { z } from 'zod';
import type { ItemId, LaunchToken, TerminalApp } from '@shared/domain';
import { hookSettings, promptAfter, SUBMIT_DELAY_MS, type PromptState } from '../workspace/claude-hooks';
import { HookEventTail } from '../workspace/hook-events';

export interface TerminalLaunch {
  token: LaunchToken;
  /** The item Claude starts on. */
  itemId: ItemId;
  /** The tab or Space name. */
  title: string;
  folder: string;
  /** Claude and its arguments. Never passed through a shell as text: see each adapter. */
  argv: readonly string[];
}

/** A Claude session Sagelight may have opened: the name it gave it, and the handles the app returned at launch. */
export interface SessionProbe {
  key: string;
  title: string;
  handles: readonly string[];
}

export interface TerminalAppLauncher {
  /** Opens Claude. Returns a handle that finds the session later, or null when its name is enough. */
  open(launch: TerminalLaunch): Promise<string | null>;
  /** The probes whose Claude session is still open, by key, with the handle `focus` takes. Empty when it can't tell. */
  findSessions(probes: readonly SessionProbe[]): Promise<Map<string, string>>;
  /** Brings the app to the front on the session. */
  focus(handle: string): Promise<void>;
  /**
   * Sends `prompt` (one line) to the session's Claude as the owner's next message, and brings the app to the front on
   * it, but only once Claude's turn is over, as Sagelight's hooks in the session tell it: mid-turn, the Enter could
   * answer a permission prompt. Absent in Herdr, as `herdr-app` can't type into a terminal.
   */
  send?(handle: string, prompt: string): Promise<SendOutcome>;
  /**
   * Whether Claude still runs in a session `findSessions` found. Absent where it finds only sessions Claude runs in
   * (iTerm, Herdr); the Workspace also finds a Space whose Claude ended.
   */
  isRunning?(handle: string): boolean;
  /**
   * Every tab or Space open in the app, Claude still running in it or not, with the handle `close` takes and its name
   * (null when the app can't tell it). Empty when the app isn't running.
   */
  listWindows(): Promise<OpenWindowHandle[]>;
  /** Closes the tab or Space and ends what runs in it. Does not bring the app to the front. */
  close(handle: string): Promise<void>;
}

export interface OpenWindowHandle {
  handle: string;
  title: string | null;
}

/**
 * What `send` did: sent the message; sent nothing as Claude is mid-turn (busy); or sent nothing as the app can't tell
 * whether Claude is ready for it (unknown: no word yet from Sagelight's hooks in the session, none at all in one opened
 * before them, or Claude's session ended), so the owner pastes it instead.
 */
export type SendOutcome = 'sent' | 'busy' | 'unknown';

/** desktop.runTerminalApp in production: stdout, or a rejection carrying stderr and the spawn error code. */
export type RunApp = (file: string, args: readonly string[]) => Promise<string>;

export interface TerminalAppRunners {
  /** Runs commands that change something: opening, focusing. */
  run: RunApp;
  /** Runs read-only queries: `herdr-app ls`, `ps`, listing iTerm's sessions. Polled, so it must never prompt. */
  query: RunApp;
}

export const TERMINAL_APP_LABEL: Record<TerminalApp, string> = { iterm: 'iTerm', herdr: 'Herdr', native: 'Workspace' };

const posixQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

const notInstalled = (error: unknown): boolean => (error as { code?: unknown }).code === 'ENOENT';

const MAX_TITLE = 48;
export const shortTitle = (title: string): string =>
  title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1).trimEnd()}…` : title;

// ---------- Herdr ----------

/** The Herdr app's own command line, installed beside it in `~/.local/bin`. Not `herdr`, which drives its TUI server. */
export const HERDR_APP = 'herdr-app';

/** `herdr-app do space.new` takes one JSON object, so the argv reaches Herdr as data, never as shell text. */
export function herdrSpaceArgs(launch: TerminalLaunch): string[] {
  const space = { name: shortTitle(launch.title), folder: launch.folder, argv: [...launch.argv], focus: true };
  return ['do', 'space.new', JSON.stringify(space)];
}

/** The Herdr app's macOS bundle id: `open -b` brings its window to the front without starting a second copy. */
export const HERDR_BUNDLE_ID = 'dev.herdr.app';

/** What Herdr's agent detection calls Claude Code in `herdr-app ls`. */
const CLAUDE_CODE = 'claude-code';

/** `herdr-app ls`, as far as Resume reads it. Anything else in it may change. */
const herdrListing = z.object({
  spaces: z.array(
    z.object({
      id: z.string(),
      name: z.string().nullable(),
      tabs: z.array(
        z.object({ terminals: z.array(z.object({ terminal: z.string(), app: z.string().nullable().optional() })) }),
      ),
    }),
  ),
});

const herdrHandle = z.object({ space: z.string(), terminal: z.string() });
/** What `close` takes: a Space, from `listWindows` or from a session handle. */
const herdrSpaceHandle = z.object({ space: z.string() });

/**
 * Opens a new Space in the running Herdr app and brings Herdr to the front, so the owner lands on it. `focus: true`
 * only selects the Space inside Herdr. Fails with a message when Herdr is not open. A session is open while a Space
 * with the launch's name has Claude Code running in it.
 */
export class HerdrApp implements TerminalAppLauncher {
  constructor(
    private readonly runners: TerminalAppRunners,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  async open(launch: TerminalLaunch): Promise<null> {
    try {
      await this.runners.run(HERDR_APP, ['status']);
    } catch (error) {
      throw new Error(
        notInstalled(error)
          ? `${HERDR_APP} isn't on PATH. Install Herdr, or pick iTerm in Settings → Start.`
          : "Herdr isn't open. Open Herdr, then try again.",
        { cause: error },
      );
    }
    await this.runners.run(HERDR_APP, herdrSpaceArgs(launch));
    await this.raise();
    return null;
  }

  async findSessions(probes: readonly SessionProbe[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    if (probes.length === 0) return found;
    let spaces: z.infer<typeof herdrListing>['spaces'];
    try {
      spaces = herdrListing.parse(JSON.parse(await this.runners.query(HERDR_APP, ['ls']))).spaces;
    } catch {
      return found;
    }
    for (const probe of probes) {
      const name = shortTitle(probe.title);
      for (const space of spaces) {
        if (space.name !== name) continue;
        const claude = space.tabs.flatMap((tab) => tab.terminals).find((terminal) => terminal.app === CLAUDE_CODE);
        if (!claude) continue;
        found.set(probe.key, JSON.stringify({ space: space.id, terminal: claude.terminal }));
        break;
      }
    }
    return found;
  }

  async focus(handle: string): Promise<void> {
    const { space, terminal } = herdrHandle.parse(JSON.parse(handle));
    await this.runners.run(HERDR_APP, ['do', 'space.select', JSON.stringify({ id: space })]);
    // The Space is showing either way; the agent's own tab is a nicety.
    await this.runners.run(HERDR_APP, ['do', 'agent.focus', JSON.stringify({ terminal })]).catch(() => {});
    await this.raise();
  }

  async listWindows(): Promise<OpenWindowHandle[]> {
    try {
      const { spaces } = herdrListing.parse(JSON.parse(await this.runners.query(HERDR_APP, ['ls'])));
      return spaces.map((space) => ({ handle: JSON.stringify({ space: space.id }), title: space.name }));
    } catch {
      return [];
    }
  }

  async close(handle: string): Promise<void> {
    const { space } = herdrSpaceHandle.parse(JSON.parse(handle));
    try {
      await this.runners.run(HERDR_APP, ['do', 'space.close', JSON.stringify({ id: space, confirmed: true })]);
    } catch (error) {
      throw new Error(`Couldn't close the Herdr Space: ${describe(error)}`, { cause: error });
    }
  }

  private async raise(): Promise<void> {
    if (this.platform !== 'darwin') return;
    // Herdr has done its part either way; failing to raise the window is not worth an error.
    await this.runners.run('open', ['-b', HERDR_BUNDLE_ID]).catch(() => {});
  }
}

// ---------- iTerm ----------

/**
 * Brings iTerm to the front (`activate`), opens a tab in its front window (a window when it has none), types
 * `item 1 of argv` into it, and prints the session's unique id. The command arrives as an osascript argument, so
 * nothing is spliced into AppleScript source.
 */
export const ITERM_SCRIPT = `on run argv
  set theCommand to item 1 of argv
  set tabName to item 2 of argv
  set wasRunning to application "iTerm" is running
  tell application "iTerm"
    activate
    if wasRunning and (count of windows) > 0 then
      tell current window to create tab with default profile
    else if (count of windows) = 0 then
      create window with default profile
    end if
    tell current session of current window
      set name to tabName
      write text theCommand
      return unique id
    end tell
  end tell
end run`;

/** Every iTerm session as `<unique id> TAB <tty>` lines; nothing when iTerm is not running, which it never starts. */
export const ITERM_SESSIONS_SCRIPT = `if application "iTerm" is not running then return ""
set out to ""
tell application "iTerm"
  repeat with aWindow in windows
    repeat with aTab in tabs of aWindow
      repeat with aSession in sessions of aTab
        set out to out & (unique id of aSession) & (character id 9) & (tty of aSession) & (character id 10)
      end repeat
    end repeat
  end repeat
end tell
return out`;

/** Closes the session whose unique id is `item 1 of argv`, without bringing iTerm to the front. Prints "ok" when it did. */
export const ITERM_CLOSE_SCRIPT = `on run argv
  set wanted to item 1 of argv
  if application "iTerm" is not running then return ""
  tell application "iTerm"
    repeat with aWindow in windows
      repeat with aTab in tabs of aWindow
        repeat with aSession in sessions of aTab
          if (unique id of aSession) is wanted then
            tell aSession to close
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return ""
end run`;

/** Shows the session whose unique id is `item 1 of argv` and brings iTerm to the front. Prints "ok" when it did. */
export const ITERM_FOCUS_SCRIPT = `on run argv
  set wanted to item 1 of argv
  if application "iTerm" is not running then return ""
  tell application "iTerm"
    repeat with aWindow in windows
      repeat with aTab in tabs of aWindow
        repeat with aSession in sessions of aTab
          if (unique id of aSession) is wanted then
            select aWindow
            tell aTab to select
            tell aSession to select
            activate
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return ""
end run`;

/**
 * Shows the session whose unique id is `item 1 of argv` as `ITERM_FOCUS_SCRIPT` does, types `item 2 of argv` there
 * with no newline, waits `item 3 of argv` milliseconds, then sends Enter (a carriage return) as a write of its own.
 * Prints "ok" when it did. The text arrives as an osascript argument, so nothing is spliced into AppleScript source.
 */
export const ITERM_SEND_SCRIPT = `on run argv
  set wanted to item 1 of argv
  set theText to item 2 of argv
  set submitDelay to ((item 3 of argv) as integer) / 1000
  if application "iTerm" is not running then return ""
  tell application "iTerm"
    repeat with aWindow in windows
      repeat with aTab in tabs of aWindow
        repeat with aSession in sessions of aTab
          if (unique id of aSession) is wanted then
            select aWindow
            tell aTab to select
            tell aSession to select
            activate
            tell aSession to write text theText newline false
            delay submitDelay
            tell aSession to write text (character id 13) newline false
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return ""
end run`;

/** The terminals running Claude, from `ps -A -o tty=,comm=`: `ttys004` for each line whose command is claude. */
export function claudeTerminals(ps: string): Set<string> {
  const terminals = new Set<string>();
  for (const line of ps.split('\n')) {
    const match = /^\s*(\S+)\s+(.+?)\s*$/.exec(line);
    if (match && match[1] !== '??' && basename(match[2]!) === 'claude') terminals.add(match[1]!);
  }
  return terminals;
}

/** A script that runs the argv, each word single-quoted, so a multi-line prompt survives intact. */
export function launchScript(launch: TerminalLaunch): string {
  return [
    '#!/bin/sh',
    `# Written by Sagelight: ${shortTitle(launch.title).replaceAll('\n', ' ')}`,
    `exec ${launch.argv.map(posixQuote).join(' ')}`,
    '',
  ].join('\n');
}

/** What iTerm types: go to the folder, so the tab stays there after Claude exits, then run the script. */
export const itermCommand = (folder: string, script: string): string =>
  `cd ${posixQuote(folder)} && /bin/sh ${posixQuote(script)}`;

/** A message as iTerm types it: one line, each run of control characters a space, so it presses no key. */
const typedText = (message: string): string => message.replace(/\p{Cc}+/gu, ' ');

/** The name a session's hook events are read by, `<session id>.jsonl`; null for an id unfit for a file name. */
const eventsName = (session: string): string | null => (/^[\w:.-]+$/.test(session) ? `${session}.jsonl` : null);

const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Opens a new iTerm tab through AppleScript. macOS asks the owner once to let Sagelight control iTerm. Claude rewrites
 * the tab's name, so a session is found by the unique id `open` returned: open while its tty still runs claude.
 * Claude there runs with Sagelight's hooks, which append to `<launch token>.jsonl` beside the launch script;
 * `<session id>.jsonl` links to it, so `send` reads where Claude's prompt is from the session id alone, after a
 * restart too. A session opened before the hooks has no link, so `send` can't tell and types nothing.
 */
export class ItermApp implements TerminalAppLauncher {
  /** Where each session's Claude prompt is, by session id, as far as its hook events say. */
  private readonly prompts = new Map<string, PromptState>();
  private readonly events: HookEventTail;

  constructor(
    private readonly runners: TerminalAppRunners,
    /** Where launch scripts, and their Claude's hook events, go: `<userData>/launches`. */
    private readonly scriptsDir: string,
  ) {
    this.events = new HookEventTail(scriptsDir, (session, payload) => {
      const prompt = promptAfter(typeof payload.hook_event_name === 'string' ? payload.hook_event_name : '');
      if (prompt !== null) this.prompts.set(session, prompt);
    });
  }

  async open(launch: TerminalLaunch): Promise<string | null> {
    mkdirSync(this.scriptsDir, { recursive: true });
    const script = join(this.scriptsDir, `${launch.token}.sh`);
    const events = `${launch.token}.jsonl`;
    const [binary, ...rest] = launch.argv;
    const argv = [binary!, '--settings', hookSettings(join(this.scriptsDir, events)), ...rest];
    writeFileSync(script, launchScript({ ...launch, argv }), { mode: 0o700 });
    let id: string;
    try {
      id = await this.runners.run('osascript', [
        '-e',
        ITERM_SCRIPT,
        itermCommand(launch.folder, script),
        shortTitle(launch.title),
      ]);
    } catch (error) {
      throw new Error(`Couldn't open iTerm: ${describe(error)}`, { cause: error });
    }
    const session = id.trim();
    const link = eventsName(session);
    if (link !== null) {
      // Replaces any link left by name, so opening converges whatever was there.
      rmSync(join(this.scriptsDir, link), { force: true });
      symlinkSync(events, join(this.scriptsDir, link));
    }
    return session || null;
  }

  /**
   * Types the message at Claude's prompt, then Enter, once its hooks say its turn is over; busy until they say so
   * again, so a second message waits for Claude to take the first. Mid-turn it sends nothing; with no word from the
   * hooks, or after Claude's session ended, it can't tell, so it sends nothing either.
   */
  async send(handle: string, prompt: string): Promise<SendOutcome> {
    const name = eventsName(handle);
    if (name !== null) this.events.drain(name);
    const state = this.prompts.get(handle);
    if (state !== 'ready') return state === 'busy' ? 'busy' : 'unknown';
    this.prompts.set(handle, 'busy');
    let typed: string;
    try {
      typed = await this.runners.run('osascript', [
        '-e',
        ITERM_SEND_SCRIPT,
        handle,
        typedText(prompt),
        String(SUBMIT_DELAY_MS),
      ]);
    } catch (error) {
      throw new Error(`Couldn't type into iTerm: ${describe(error)}`, { cause: error });
    }
    if (typed.trim() !== 'ok') throw new Error('That iTerm tab has closed.');
    return 'sent';
  }

  async findSessions(probes: readonly SessionProbe[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    // Only sessions Sagelight opened are looked for, so iTerm is never asked when there are none.
    if (!probes.some((probe) => probe.handles.length > 0)) return found;
    let ttyOf: Map<string, string>;
    let claude: Set<string>;
    try {
      const listing = await this.runners.query('osascript', ['-e', ITERM_SESSIONS_SCRIPT]);
      ttyOf = new Map(
        listing
          .split('\n')
          .map((line) => line.split('\t'))
          .filter((parts): parts is [string, string] => parts.length === 2 && parts[0] !== '')
          .map(([id, tty]) => [id, tty.replace(/^\/dev\//, '')]),
      );
      if (ttyOf.size === 0) return found;
      claude = claudeTerminals(await this.runners.query('ps', ['-A', '-o', 'tty=,comm=']));
    } catch {
      return found;
    }
    for (const probe of probes) {
      const open = probe.handles.findLast((handle) => claude.has(ttyOf.get(handle) ?? ''));
      if (open !== undefined) found.set(probe.key, open);
    }
    return found;
  }

  /** Every session's unique id; iTerm's names are Claude's to rewrite, so none is given. */
  async listWindows(): Promise<OpenWindowHandle[]> {
    try {
      const listing = await this.runners.query('osascript', ['-e', ITERM_SESSIONS_SCRIPT]);
      return listing
        .split('\n')
        .map((line) => line.split('\t')[0] ?? '')
        .filter((id) => id !== '')
        .map((handle) => ({ handle, title: null }));
    } catch {
      return [];
    }
  }

  async close(handle: string): Promise<void> {
    let closed: string;
    try {
      closed = await this.runners.run('osascript', ['-e', ITERM_CLOSE_SCRIPT, handle]);
    } catch (error) {
      throw new Error(`Couldn't close the iTerm tab: ${describe(error)}`, { cause: error });
    }
    if (closed.trim() !== 'ok') throw new Error('That iTerm tab has already closed.');
  }

  async focus(handle: string): Promise<void> {
    let shown: string;
    try {
      shown = await this.runners.run('osascript', ['-e', ITERM_FOCUS_SCRIPT, handle]);
    } catch (error) {
      throw new Error(`Couldn't switch to iTerm: ${describe(error)}`, { cause: error });
    }
    if (shown.trim() !== 'ok') throw new Error('That iTerm tab has closed.');
  }
}
