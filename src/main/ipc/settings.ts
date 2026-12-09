import { BrowserWindow, ipcMain } from 'electron';
import { z } from 'zod';
import type { JiraConnection, Prerequisite } from '@shared/domain';
import { IPC } from '@shared/ipc';
import type { SettingsStore } from '../domain/ports';
import { settingsPatchSchema } from '../infra/settings/persistent-settings-store';
import { desktop } from '../platform/desktop';

export interface SettingsIpcDeps {
  settings: SettingsStore;
  checkPrerequisites: () => Promise<readonly Prerequisite[]>;
  testJira: () => Promise<JiraConnection>;
}

export function registerSettingsIpc({ settings, checkPrerequisites, testJira }: SettingsIpcDeps): void {
  ipcMain.handle(IPC.settings.get, () => settings.get());
  ipcMain.handle(IPC.settings.update, (_event, patch: unknown) => settings.update(settingsPatchSchema.parse(patch)));
  ipcMain.handle(IPC.settings.setApiKey, (_event, key: unknown) =>
    settings.setApiKey(z.string().nullable().parse(key)),
  );
  ipcMain.handle(IPC.settings.setJiraToken, (_event, token: unknown) =>
    settings.setJiraToken(z.string().nullable().parse(token)),
  );
  ipcMain.handle(IPC.settings.testJira, () => testJira());
  ipcMain.handle(IPC.settings.checkPrerequisites, () => checkPrerequisites());
  ipcMain.handle(IPC.settings.pickFolder, (event) =>
    desktop.pickFolder('Choose a folder', BrowserWindow.fromWebContents(event.sender) ?? undefined),
  );
}
