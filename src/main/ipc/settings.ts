import { BrowserWindow, ipcMain } from 'electron';
import { z } from 'zod';
import type { AppSettings, JiraConnection, Prerequisite } from '@shared/domain';
import { IPC } from '@shared/ipc';
import type { SettingsStore } from '../domain/ports';
import { settingsPatchSchema } from '../infra/settings/persistent-settings-store';
import { desktop } from '../platform/desktop';

export interface SettingsIpcDeps {
  settings: SettingsStore;
  checkPrerequisites: () => Promise<readonly Prerequisite[]>;
  testJira: () => Promise<JiraConnection>;
  /** e2e only (SAGELIGHT_FAKE_JIRA_API): the fake stands in for the token, so the renderer sees one saved. */
  jiraTokenStandIn?: boolean;
}

export function registerSettingsIpc({
  settings,
  checkPrerequisites,
  testJira,
  jiraTokenStandIn = false,
}: SettingsIpcDeps): void {
  const shown = (current: AppSettings): AppSettings =>
    jiraTokenStandIn ? { ...current, hasJiraToken: true } : current;
  ipcMain.handle(IPC.settings.get, () => shown(settings.get()));
  ipcMain.handle(IPC.settings.update, (_event, patch: unknown) =>
    shown(settings.update(settingsPatchSchema.parse(patch))),
  );
  ipcMain.handle(IPC.settings.setApiKey, (_event, key: unknown) =>
    shown(settings.setApiKey(z.string().nullable().parse(key))),
  );
  ipcMain.handle(IPC.settings.setJiraToken, (_event, token: unknown) =>
    shown(settings.setJiraToken(z.string().nullable().parse(token))),
  );
  ipcMain.handle(IPC.settings.testJira, () => testJira());
  ipcMain.handle(IPC.settings.checkPrerequisites, () => checkPrerequisites());
  ipcMain.handle(IPC.settings.pickFolder, (event) =>
    desktop.pickFolder('Choose a folder', BrowserWindow.fromWebContents(event.sender) ?? undefined),
  );
}
