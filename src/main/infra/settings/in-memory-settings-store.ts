import type { AppSettings, SettingsPatch } from '@shared/domain';
import type { SettingsStore } from '../../domain/ports';
import { DEFAULT_SETTINGS } from './defaults';

/** Non-persistent SettingsStore: a test fake, and the placeholder until the persistent store is wired. */
export class InMemorySettingsStore implements SettingsStore {
  private settings: AppSettings;
  private apiKey: string | null = null;
  private jiraToken: string | null = null;

  constructor(initial: SettingsPatch = {}) {
    this.settings = { ...DEFAULT_SETTINGS, ...initial };
  }

  get(): AppSettings {
    return this.settings;
  }

  update(patch: SettingsPatch): AppSettings {
    this.settings = { ...this.settings, ...patch };
    return this.settings;
  }

  setApiKey(key: string | null): AppSettings {
    this.apiKey = key;
    this.settings = { ...this.settings, hasApiKey: key !== null };
    return this.settings;
  }

  getApiKey(): string | null {
    return this.apiKey;
  }

  setJiraToken(token: string | null): AppSettings {
    this.jiraToken = token;
    this.settings = { ...this.settings, hasJiraToken: token !== null };
    return this.settings;
  }

  getJiraToken(): string | null {
    return this.jiraToken;
  }
}
