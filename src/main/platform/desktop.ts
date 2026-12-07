// Every call that shows OS-level UI goes through here: the app's own windows, browser tabs, Finder windows, folder
// pickers, notifications. In background mode (SAGELIGHT_BACKGROUND=1: tests, selftests, agents) nothing is shown.
// Each call is appended to `<userData>/desktop-calls.jsonl` instead, so tests can assert on it, and pickers resolve
// from SAGELIGHT_PICK_FOLDER.

import { app, dialog, Notification, shell, type BrowserWindow } from 'electron';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

export const isBackground = (): boolean => process.env.SAGELIGHT_BACKGROUND === '1';

export type DesktopCall =
  | { type: 'showWindow'; title: string }
  | { type: 'openExternal'; url: string }
  | { type: 'openPath'; path: string }
  | { type: 'pickFolder'; title: string }
  | { type: 'notify'; title: string; body: string }
  | { type: 'badge'; count: number };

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

  async openPath(path: string): Promise<void> {
    if (isBackground()) return record({ type: 'openPath', path });
    await shell.openPath(path);
  },

  /** Null when the owner cancels. In background mode, returns SAGELIGHT_PICK_FOLDER (or null). */
  async pickFolder(title: string, parent?: BrowserWindow): Promise<string | null> {
    if (isBackground()) {
      record({ type: 'pickFolder', title });
      return process.env.SAGELIGHT_PICK_FOLDER ?? null;
    }
    const options = {
      title,
      properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>,
    };
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  },

  /** Shows an OS notification; `onClick` runs when the owner clicks it. */
  notify(title: string, body: string, onClick?: () => void): void {
    if (isBackground()) return record({ type: 'notify', title, body });
    const notification = new Notification({ title, body });
    if (onClick) notification.on('click', onClick);
    notification.show();
  },

  setBadgeCount(count: number): void {
    if (isBackground()) return record({ type: 'badge', count });
    app.setBadgeCount(count);
  },
};
