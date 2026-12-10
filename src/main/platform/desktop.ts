// Every call that shows OS-level UI goes through here: the app's own windows, browser tabs, Finder windows, folder
// pickers, and the terminal apps Start opens Claude in. In background mode (SAGELIGHT_BACKGROUND=1: tests, selftests, agents) nothing is shown.
// Each call is appended to `<userData>/desktop-calls.jsonl` instead, so tests can assert on it, and pickers resolve
// from SAGELIGHT_PICK_FOLDER.

import { app, dialog, shell, type BrowserWindow } from 'electron';
import { execFile } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

export const isBackground = (): boolean => process.env.SAGELIGHT_BACKGROUND === '1';

export type DesktopCall =
  | { type: 'showWindow'; title: string }
  | { type: 'openExternal'; url: string }
  | { type: 'openPath'; path: string }
  | { type: 'pickFolder'; title: string; startAt?: string }
  | { type: 'terminalApp'; file: string; args: readonly string[] }
  | { type: 'chime'; kind: 'done' | 'waiting' };

function record(call: DesktopCall): void {
  appendFileSync(join(app.getPath('userData'), 'desktop-calls.jsonl'), `${JSON.stringify(call)}\n`);
}

export const desktop = {
  /** Shows one of the app's windows and gives it focus, restoring it if minimized: at launch, or on the owner's click. */
  showWindow(win: BrowserWindow): void {
    if (isBackground()) return record({ type: 'showWindow', title: win.getTitle() });
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  },

  async openExternal(url: string): Promise<void> {
    if (isBackground()) return record({ type: 'openExternal', url });
    await shell.openExternal(url);
  },

  /** A short system sound: Glass when Claude finishes, Ping when it needs the owner. Never fails. */
  chime(kind: 'done' | 'waiting'): void {
    if (isBackground()) return record({ type: 'chime', kind });
    if (process.platform !== 'darwin') return shell.beep();
    const sound = `/System/Library/Sounds/${kind === 'done' ? 'Glass' : 'Ping'}.aiff`;
    execFile('afplay', [sound], () => undefined);
  },

  async openPath(path: string): Promise<void> {
    if (isBackground()) return record({ type: 'openPath', path });
    await shell.openPath(path);
  },

  /** Opens at `startAt` when given. Null when the owner cancels. In background mode, returns SAGELIGHT_PICK_FOLDER (or null). */
  async pickFolder(title: string, parent?: BrowserWindow, startAt?: string): Promise<string | null> {
    if (isBackground()) {
      record({ type: 'pickFolder', title, ...(startAt && { startAt }) });
      return process.env.SAGELIGHT_PICK_FOLDER ?? null;
    }
    const options = {
      title,
      ...(startAt && { defaultPath: startAt }),
      properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>,
    };
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  },

  /**
   * Runs a command that drives a terminal app: `osascript` for iTerm, `herdr-app` for Herdr. Resolves with its stdout;
   * rejects with its stderr. In background mode it only records the call and resolves with ''.
   */
  async runTerminalApp(file: string, args: readonly string[]): Promise<string> {
    if (isBackground()) {
      record({ type: 'terminalApp', file, args });
      return '';
    }
    return runCommand(file, args);
  },

  /**
   * Runs a read-only query of a terminal app: `herdr-app ls`, `ps`, or `osascript` listing iTerm's sessions. Background
   * mode runs it too, so tests can answer it with a fake on PATH, except osascript, which answers ''.
   */
  async queryTerminalApp(file: string, args: readonly string[]): Promise<string> {
    if (isBackground() && file === 'osascript') return '';
    return runCommand(file, args);
  },
};

/** Resolves with stdout; rejects with stderr as the message and the spawn error code. */
async function runCommand(file: string, args: readonly string[]): Promise<string> {
  try {
    const { stdout } = await promisify(execFile)(file, [...args], { timeout: 30_000 });
    return stdout;
  } catch (error) {
    const detail = (error as { stderr?: string }).stderr?.trim();
    throw Object.assign(new Error(detail || String(error)), { code: (error as { code?: unknown }).code });
  }
}
