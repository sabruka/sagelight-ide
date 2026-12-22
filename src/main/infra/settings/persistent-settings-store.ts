import { z } from 'zod';
import {
  FOCUS_IDS,
  INTAKE_GROUP_IDS,
  JIRA_SITE,
  TERMINAL_APPS,
  THEME_IDS,
  type AppSettings,
  type SettingsPatch,
} from '@shared/domain';
import type { SettingsStore } from '../../domain/ports';
import { CHANNEL, normalizeChannel } from '../../domain/pull-requests';
import { DEFAULT_SETTINGS, LEGACY_DEFAULTS } from './defaults';
import { FACTORY_STEPS, type FactoryStep } from '@shared/factory';
import { availablePets, LOCKED_PETS, PET_IDS } from '@shared/pets';
import { IDE_STATUSES, IDE_STATUS_LABEL, type IdeStatus } from '@shared/statuses';

/** The slice of electron-store the settings use; a Map-backed fake in tests. */
export interface KeyValueStore {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  delete(key: string): void;
}

/** Electron's safeStorage (OS keychain), injected so tests run without Electron. */
export interface SecretCipher {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

const minutes = z
  .number()
  .int()
  .min(1)
  .max(24 * 60);

/** A Slack channel name or id, a team or a GitHub login as typed: trimmed, a leading `#` or `@` dropped. */
const name = z
  .string()
  .trim()
  .transform((value) => value.replace(/^[#@]/, ''))
  .pipe(z.string().min(1));

/** Distinct names, in the order given. */
const names = z.array(name).transform((list) => [...new Set(list)]);

/** A slash command as Claude Code takes it, such as `/personal_scripts:pick-up-ticket`: one word, nothing to run. */
export const SKILL = /^\/[A-Za-z0-9_][A-Za-z0-9_:.-]*$/;

/** Folders as typed, trimmed and distinct; `~` is expanded where they are read. */
const folders = z.array(z.string().trim().pipe(z.string().min(1))).transform((list) => [...new Set(list)]);

/** One priority as typed: trimmed, at most a long sentence. */
const priority = z
  .string()
  .trim()
  .min(1, 'Write what to prioritize.')
  .max(300, 'Keep each priority under 300 characters.');

/** Distinct priorities: an entry on both sides keeps its first place, before the algorithm. */
const priorities = z
  .object({ before: z.array(priority).max(30), after: z.array(priority).max(30) })
  .transform(({ before, after }) => {
    const first = [...new Set(before)];
    return { before: first, after: [...new Set(after)].filter((entry) => !first.includes(entry)) };
  });

/** Each status's other Jira names: trimmed, distinct ignoring case, each name under one status only (the first). */
const statusTranslations = z
  .object(
    Object.fromEntries(
      IDE_STATUSES.map((status) => [
        status,
        z
          .array(
            z
              .string()
              .trim()
              .max(100, 'Keep each status name under 100 characters.')
              .regex(/^[^"\\`\n]*$/, 'A status name has no quotes, backslashes or backticks.'),
          )
          .max(50),
      ]),
    ) as Record<IdeStatus, z.ZodArray<z.ZodString>>,
  )
  .strict()
  .transform((translations) => {
    const seen = new Set<string>();
    const claim = (name: string) => {
      const key = name.replace(/\s+/g, ' ').toLowerCase();
      if (name === '' || seen.has(key)) return false;
      seen.add(key);
      return true;
    };
    for (const status of IDE_STATUSES) claim(IDE_STATUS_LABEL[status]);
    return Object.fromEntries(IDE_STATUSES.map((status) => [status, translations[status].filter(claim)])) as Record<
      IdeStatus,
      string[]
    >;
  });

const SELECTED_NAMES = new Set(['selected for development', 'ready for dev', 'ready']);
const squash = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Translations saved before To Do split into Backlog and Selected for Development: Selected for Development, Ready for
 * Dev and Ready move from To Do to Selected for Development, and To Do (no longer a status's own name) and In
 * Development join Backlog and In Progress, unless the owner already put them elsewhere. Anything else passes as it is.
 */
export function splitToDo(stored: unknown): unknown {
  if (typeof stored !== 'object' || stored === null || 'selected' in stored) return stored;
  const old = stored as Record<string, unknown>;
  const toDo = Array.isArray(old['to-do']) ? (old['to-do'] as unknown[]) : [];
  const isSelected = (name: unknown) => typeof name === 'string' && SELECTED_NAMES.has(squash(name));
  const taken = new Set(
    Object.values(old).flatMap((names) =>
      (Array.isArray(names) ? names : []).filter((n) => typeof n === 'string').map(squash),
    ),
  );
  const unless = (name: string) => (taken.has(squash(name)) ? [] : [name]);
  return {
    ...old,
    'to-do': [...toDo.filter((name) => !isSelected(name)), ...unless('To Do')],
    selected: toDo.filter(isSelected),
    'in-progress': [...(Array.isArray(old['in-progress']) ? old['in-progress'] : []), ...unless('In Development')],
  };
}

/** The Jira Cloud site as typed: trimmed, lowercased, one trailing `/` dropped; blank is none. */
const jira = z.object({
  site: z
    .string()
    .nullable()
    .transform((value) => (value ?? '').trim().toLowerCase().replace(/\/$/, ''))
    .pipe(
      z
        .string()
        .refine((value) => value === '' || JIRA_SITE.test(value), 'Use an https://<name>.atlassian.net address.'),
    )
    .transform((value) => (value === '' ? null : value)),
  email: z
    .string()
    .nullable()
    .transform((value) => (value ?? '').trim())
    .pipe(z.union([z.literal(''), z.string().email('Use the email you sign in to Jira with.').max(254)]))
    .transform((value) => (value === '' ? null : value)),
});

/** A spot on the Factory's floor: fractions of its width and height. */
const factoryPoint = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).strict();

/** Each Factory area's centre, keyed by step; `point` reads each one. */
const factoryLayoutOf = <T extends z.ZodType>(point: (step: FactoryStep) => T) =>
  z.object(Object.fromEntries(FACTORY_STEPS.map((step) => [step, point(step)])) as Record<FactoryStep, T>);

const fields = {
  models: z.object({ fetch: z.string().min(1), rank: z.string().min(1) }),
  terminalApp: z.enum(TERMINAL_APPS),
  pickUpSkill: z
    .string()
    .trim()
    .refine(
      (value) => value === '' || SKILL.test(value),
      'A skill is a slash command with no spaces, such as /pick-up-ticket. Leave it empty for the built-in prompt.',
    ),
  qaPrompt: z
    .string()
    .trim()
    .min(1, 'Write what QA should ask Claude.')
    .max(4000, 'Keep the QA prompt under 4,000 characters.'),
  multiRepoFolder: z.string().trim().min(1, 'Name the folder that holds your multi-repo projects.'),
  reviewChannel: z
    .string()
    .refine((value) => value.trim() === '' || CHANNEL.test(value.trim()), 'Name a Slack channel, such as pr-requests.')
    .transform(normalizeChannel),
  slackCertaintyThreshold: z
    .number()
    .int('Use a whole number from 0 to 100.')
    .min(0, 'Use a whole number from 0 to 100.')
    .max(100, 'Use a whole number from 0 to 100.'),
  repoFolders: folders,
  workspaceMap: z.record(z.string().min(1), z.string().min(1)),
  autoRefresh: z.object({ free: minutes.nullable(), claude: minutes.nullable() }),
  priorities,
  statusTranslations,
  theme: z.enum(THEME_IDS),
  /** Stored in FOCUS_IDS order, so a selection has one form. */
  focus: z.array(z.enum(FOCUS_IDS)).transform((list) => FOCUS_IDS.filter((id) => list.includes(id))),
  collapsedGroups: z
    .array(z.enum(INTAKE_GROUP_IDS))
    .transform((list) => INTAKE_GROUP_IDS.filter((id) => list.includes(id))),
  onCall: z.object({ channels: names, teams: names }),
  ignoredReviewers: names,
  jira,
  rowControls: z.object({ bump: z.boolean(), park: z.boolean(), pin: z.boolean(), snooze: z.boolean() }).strict(),
  workspaceChime: z.boolean(),
  planningFolder: z.string().trim().min(1, 'Name the folder Planning keeps its projects in.').max(1000),
  pet: z.enum(PET_IDS).nullable(),
  factoryLayout: factoryLayoutOf(() => factoryPoint).strict(),
  setupDone: z.boolean(),
};

/** What the renderer may send to `settings.update`. The unlocked pets are not in it: only a key adds to them. */
export const settingsPatchSchema = z.object(fields).partial().strict();

/** The locked pets a key unlocked, in PET_IDS order. Anything else stored there, unknown or never locked, drops out. */
const unlockedPets = z
  .array(z.unknown())
  .transform((list) => PET_IDS.filter((id) => LOCKED_PETS.has(id) && list.includes(id)))
  .catch([]);

/**
 * What is on disk: a field that fails to parse falls back to its default instead of losing the rest. Keys the app no
 * longer reads, such as `agentsDir`, `projectsDir` or `customCommands`, are dropped.
 */
const storedSchemaWith = (defaults: AppSettings) =>
  z.object({
    models: fields.models.catch(defaults.models),
    terminalApp: fields.terminalApp.catch(defaults.terminalApp),
    pickUpSkill: fields.pickUpSkill.catch(defaults.pickUpSkill),
    qaPrompt: fields.qaPrompt.catch(defaults.qaPrompt),
    multiRepoFolder: fields.multiRepoFolder.catch(defaults.multiRepoFolder),
    reviewChannel: fields.reviewChannel.catch(defaults.reviewChannel),
    slackCertaintyThreshold: fields.slackCertaintyThreshold.catch(defaults.slackCertaintyThreshold),
    repoFolders: fields.repoFolders.catch([...defaults.repoFolders]),
    workspaceMap: fields.workspaceMap.catch(defaults.workspaceMap),
    autoRefresh: fields.autoRefresh.catch(defaults.autoRefresh),
    priorities: fields.priorities.catch({ before: [], after: [] }),
    statusTranslations: z
      .preprocess(splitToDo, fields.statusTranslations)
      .catch(() => structuredClone(defaults.statusTranslations) as Record<IdeStatus, string[]>),
    theme: fields.theme.catch(defaults.theme),
    focus: fields.focus.catch([]),
    collapsedGroups: fields.collapsedGroups.catch([]),
    onCall: fields.onCall.catch({ channels: [...defaults.onCall.channels], teams: [] }),
    ignoredReviewers: fields.ignoredReviewers.catch([...defaults.ignoredReviewers]),
    jira: fields.jira.catch({ site: null, email: null }),
    rowControls: fields.rowControls.catch({ ...defaults.rowControls }),
    workspaceChime: fields.workspaceChime.catch(defaults.workspaceChime),
    planningFolder: fields.planningFolder.catch(defaults.planningFolder),
    pet: fields.pet.catch(defaults.pet),
    unlockedPets,
    // A step missing or out of the floor goes back to where it starts; the others stay where the owner put them.
    factoryLayout: factoryLayoutOf((step) => factoryPoint.catch({ ...defaults.factoryLayout[step] })).catch(() =>
      structuredClone(defaults.factoryLayout),
    ),
    setupDone: fields.setupDone.catch(defaults.setupDone),
  });

type StoredSettings = Omit<AppSettings, 'hasApiKey' | 'hasJiraToken'>;

/** A locked pet the owner has not unlocked reads as None. */
function withPickablePet(settings: StoredSettings): StoredSettings {
  const { pet, unlockedPets } = settings;
  return pet === null || availablePets(unlockedPets).includes(pet) ? settings : { ...settings, pet: null };
}

/**
 * A file from before the PR request channel and the review channels became one `reviewChannel`: the PR request channel
 * when set, else the first review channel.
 */
function withOneReviewChannel(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null) return raw;
  const old = raw as { reviewChannel?: unknown; prRequestChannel?: unknown; support?: { channels?: unknown } };
  if (old.reviewChannel !== undefined || !('prRequestChannel' in old || 'support' in old)) return raw;
  const channels: unknown[] = Array.isArray(old.support?.channels) ? old.support.channels : [];
  const requests = typeof old.prRequestChannel === 'string' ? old.prRequestChannel.trim() : '';
  const first = typeof channels[0] === 'string' ? channels[0] : '';
  return { ...raw, reviewChannel: requests || first };
}

const SETTINGS_KEY = 'settings';
const API_KEY_KEY = 'anthropicApiKey';
const JIRA_TOKEN_KEY = 'jiraApiToken';

/** Settings in electron-store; the API key only ever stored encrypted through the OS keychain. */
export class PersistentSettingsStore implements SettingsStore {
  private settings: AppSettings;
  private readonly listeners = new Set<(settings: AppSettings) => void>();

  constructor(
    private readonly kv: KeyValueStore,
    private readonly cipher: SecretCipher,
  ) {
    const raw = kv.get(SETTINGS_KEY);
    // A profile saved before first-run setup existed: keep every value it shows today, and count it as set up.
    const preSetup = typeof raw === 'object' && raw !== null && !('setupDone' in raw);
    const defaults = preSetup ? LEGACY_DEFAULTS : DEFAULT_SETTINGS;
    const stored = storedSchemaWith(defaults).safeParse(withOneReviewChannel(raw ?? {}));
    const { hasApiKey: _key, hasJiraToken: _token, ...fallback } = defaults;
    const settings = withPickablePet(stored.success ? stored.data : fallback);
    if (preSetup) kv.set(SETTINGS_KEY, settings);
    this.settings = {
      ...settings,
      hasApiKey: this.encrypted(API_KEY_KEY) !== null,
      hasJiraToken: this.encrypted(JIRA_TOKEN_KEY) !== null,
    };
  }

  get(): AppSettings {
    return this.settings;
  }

  update(patch: SettingsPatch): AppSettings {
    const { hasApiKey, hasJiraToken, ...current } = this.settings;
    const defined = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
    const next = withPickablePet({ ...current, ...defined });
    this.kv.set(SETTINGS_KEY, next);
    return this.changed({ ...next, hasApiKey, hasJiraToken });
  }

  setApiKey(key: string | null): AppSettings {
    const stored = this.storeSecret(API_KEY_KEY, key, 'API key');
    return this.changed({ ...this.settings, hasApiKey: stored });
  }

  getApiKey(): string | null {
    return this.secret(API_KEY_KEY);
  }

  setJiraToken(token: string | null): AppSettings {
    const stored = this.storeSecret(JIRA_TOKEN_KEY, token, 'Jira token');
    return this.changed({ ...this.settings, hasJiraToken: stored });
  }

  getJiraToken(): string | null {
    return this.secret(JIRA_TOKEN_KEY);
  }

  onChanged(listener: (settings: AppSettings) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Encrypts a trimmed secret under `slot`, or deletes it when blank; whether one is now stored. */
  private storeSecret(slot: string, value: string | null, label: string): boolean {
    const trimmed = value?.trim() ?? '';
    if (trimmed === '') {
      this.kv.delete(slot);
      return false;
    }
    if (!this.cipher.isEncryptionAvailable()) {
      throw new Error(`The OS keychain is not available, so the ${label} cannot be stored safely.`);
    }
    this.kv.set(slot, this.cipher.encryptString(trimmed).toString('base64'));
    return true;
  }

  private secret(slot: string): string | null {
    const encrypted = this.encrypted(slot);
    if (encrypted === null) return null;
    try {
      return this.cipher.decryptString(Buffer.from(encrypted, 'base64'));
    } catch {
      return null;
    }
  }

  private encrypted(slot: string): string | null {
    const value = this.kv.get(slot);
    return typeof value === 'string' && value !== '' ? value : null;
  }

  private changed(next: AppSettings): AppSettings {
    this.settings = next;
    for (const listener of this.listeners) listener(next);
    return next;
  }
}
