// The terminal apps Start opens Claude in. Each takes the argv to run and the folder to run it in, and opens a new
// tab (iTerm) or Space (Herdr) for it. They manage the session from there: Sagelight tracks nothing after the launch.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LaunchToken, TerminalApp } from '@shared/domain';

export interface TerminalLaunch {
  token: LaunchToken;
  /** The tab or Space name. */
  title: string;
  folder: string;
  /** Claude and its arguments. Never passed through a shell as text: see each adapter. */
  argv: readonly string[];
}

export interface TerminalAppLauncher {
  open(launch: TerminalLaunch): Promise<void>;
}

/** desktop.runTerminalApp in production: stdout, or a rejection carrying stderr and the spawn error code. */
export type RunApp = (file: string, args: readonly string[]) => Promise<string>;

export const TERMINAL_APP_LABEL: Record<TerminalApp, string> = { iterm: 'iTerm', herdr: 'Herdr' };

const posixQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

const notInstalled = (error: unknown): boolean => (error as { code?: unknown }).code === 'ENOENT';

const MAX_TITLE = 48;
const shortTitle = (title: string): string =>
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

/**
 * Opens a new Space in the running Herdr app and brings Herdr to the front, so the owner lands on it. `focus: true`
 * only selects the Space inside Herdr. Fails with a message when Herdr is not open.
 */
export class HerdrApp implements TerminalAppLauncher {
  constructor(
    private readonly run: RunApp,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  async open(launch: TerminalLaunch): Promise<void> {
    try {
      await this.run(HERDR_APP, ['status']);
    } catch (error) {
      throw new Error(
        notInstalled(error)
          ? `${HERDR_APP} isn't on PATH. Install Herdr, or pick iTerm in Settings → Start.`
          : "Herdr isn't open. Open Herdr, then try again.",
        { cause: error },
      );
    }
    await this.run(HERDR_APP, herdrSpaceArgs(launch));
    if (this.platform !== 'darwin') return;
    // The Space is open either way; failing to raise the window is not worth an error.
    await this.run('open', ['-b', HERDR_BUNDLE_ID]).catch(() => {});
  }
}

// ---------- iTerm ----------

/**
 * Brings iTerm to the front (`activate`), opens a tab in its front window (a window when it has none) and types
 * `item 1 of argv` into it. The command arrives as an osascript argument, so nothing is spliced into AppleScript source.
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
    end tell
  end tell
end run`;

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

/** Opens a new iTerm tab through AppleScript. macOS asks the owner once to let Sagelight control iTerm. */
export class ItermApp implements TerminalAppLauncher {
  constructor(
    private readonly run: RunApp,
    /** Where launch scripts go: `<userData>/launches`. */
    private readonly scriptsDir: string,
  ) {}

  async open(launch: TerminalLaunch): Promise<void> {
    mkdirSync(this.scriptsDir, { recursive: true });
    const script = join(this.scriptsDir, `${launch.token}.sh`);
    writeFileSync(script, launchScript(launch), { mode: 0o700 });
    try {
      await this.run('osascript', ['-e', ITERM_SCRIPT, itermCommand(launch.folder, script), shortTitle(launch.title)]);
    } catch (error) {
      throw new Error(`Couldn't open iTerm: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      });
    }
  }
}
