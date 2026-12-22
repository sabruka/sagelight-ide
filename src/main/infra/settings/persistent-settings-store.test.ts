import { describe, expect, it } from 'vitest';
import type { AppSettings } from '@shared/domain';
import { DEFAULT_FACTORY_LAYOUT } from '@shared/factory';
import { DEFAULT_SETTINGS, LEGACY_DEFAULTS } from './defaults';
import {
  PersistentSettingsStore,
  settingsPatchSchema,
  type KeyValueStore,
  type SecretCipher,
} from './persistent-settings-store';

function mapStore(initial: Record<string, unknown> = {}): KeyValueStore & { data: Map<string, unknown> } {
  const data = new Map(Object.entries(initial));
  return { data, get: (k) => data.get(k), set: (k, v) => void data.set(k, v), delete: (k) => void data.delete(k) };
}

// Reversible but not plaintext, which is all the store relies on.
const cipher = (available = true): SecretCipher => ({
  isEncryptionAvailable: () => available,
  encryptString: (plain) => Buffer.from(`enc:${[...plain].reverse().join('')}`),
  decryptString: (encrypted) => [...encrypted.toString().replace(/^enc:/, '')].reverse().join(''),
});

describe('PersistentSettingsStore', () => {
  it('starts from the defaults', () => {
    expect(new PersistentSettingsStore(mapStore(), cipher()).get()).toEqual(DEFAULT_SETTINGS);
  });

  it('opens Start in the Workspace with the built-in prompt on a new profile, looking in ~/git and ~/src', () => {
    expect(new PersistentSettingsStore(mapStore(), cipher()).get()).toMatchObject({
      terminalApp: 'native',
      pickUpSkill: '',
      qaPrompt: expect.stringMatching(/^QA <TICKET> using the description/),
      repoFolders: ['~/git', '~/src'],
      multiRepoFolder: '~/git/multirepo_projects',
    });
  });

  it('shows setup on a new profile, and writes nothing until something is saved', () => {
    const kv = mapStore();

    expect(new PersistentSettingsStore(kv, cipher()).get().setupDone).toBe(false);
    expect(kv.data.has('settings')).toBe(false);
  });

  it('keeps a profile saved before setup existed on the values it had, counts it as set up, and saves that once', () => {
    const kv = mapStore({ settings: { theme: 'orchid', workspaceMap: { PLAT: '/tmp/src' } } });

    const settings = new PersistentSettingsStore(kv, cipher()).get();

    expect(settings).toMatchObject({
      theme: 'orchid',
      workspaceMap: { PLAT: '/tmp/src' },
      terminalApp: 'herdr',
      pickUpSkill: '/personal_scripts:pick-up-ticket',
      reviewChannel: 'gg-devs',
      repoFolders: ['~/git', '~/src', '~/git_personal'],
      onCall: { channels: ['ask-grownups-growth-squad'], teams: [] },
      ignoredReviewers: ['wott-pr-approver'],
      setupDone: true,
    });
    const { hasApiKey: _key, hasJiraToken: _token, ...stored } = settings;
    expect(kv.data.get('settings')).toEqual(stored);
  });

  it('fills a set-up profile from the new defaults, not the legacy ones', () => {
    const kv = mapStore({ settings: { setupDone: true, theme: 'orchid' } });

    expect(new PersistentSettingsStore(kv, cipher()).get()).toMatchObject({
      theme: 'orchid',
      terminalApp: 'native',
      pickUpSkill: '',
      reviewChannel: '',
      setupDone: true,
    });
  });

  it('persists setup as done, and back to not done for Run setup again', () => {
    const kv = mapStore();
    new PersistentSettingsStore(kv, cipher()).update(settingsPatchSchema.parse({ setupDone: true }));
    expect(new PersistentSettingsStore(kv, cipher()).get().setupDone).toBe(true);

    new PersistentSettingsStore(kv, cipher()).update(settingsPatchSchema.parse({ setupDone: false }));
    expect(new PersistentSettingsStore(kv, cipher()).get().setupDone).toBe(false);
  });

  it('takes an empty pick-up skill for the built-in prompt, and refuses one with spaces', () => {
    expect(settingsPatchSchema.parse({ pickUpSkill: '  ' })).toEqual({ pickUpSkill: '' });
    expect(settingsPatchSchema.parse({ pickUpSkill: '/pick-up' })).toEqual({ pickUpSkill: '/pick-up' });
    expect(() => settingsPatchSchema.parse({ pickUpSkill: 'pick up' })).toThrow();
  });

  it('persists the Start settings for the next launch', () => {
    const kv = mapStore();
    new PersistentSettingsStore(kv, cipher()).update(
      settingsPatchSchema.parse({
        terminalApp: 'iterm',
        pickUpSkill: ' /start-ticket ',
        qaPrompt: ' Test <TICKET> on staging. ',
        repoFolders: [' ~/code ', '/srv/repos', '~/code'],
      }),
    );

    expect(new PersistentSettingsStore(kv, cipher()).get()).toMatchObject({
      terminalApp: 'iterm',
      pickUpSkill: '/start-ticket',
      qaPrompt: 'Test <TICKET> on staging.',
      repoFolders: ['~/code', '/srv/repos'],
    });
  });

  it('persists updates for the next launch', () => {
    const kv = mapStore();
    new PersistentSettingsStore(kv, cipher()).update({
      autoRefresh: { free: 10, claude: null },
      workspaceMap: { 'acme/api': '/tmp/api' },
    });

    expect(new PersistentSettingsStore(kv, cipher()).get()).toMatchObject({
      autoRefresh: { free: 10, claude: null },
      workspaceMap: { 'acme/api': '/tmp/api' },
      models: DEFAULT_SETTINGS.models,
    });
  });

  it('falls back to the default for a corrupt field and keeps the rest', () => {
    const kv = mapStore({ settings: { ...DEFAULT_SETTINGS, autoRefresh: 'often', repoFolders: ['/tmp/src'] } });

    expect(new PersistentSettingsStore(kv, cipher()).get()).toMatchObject({
      autoRefresh: DEFAULT_SETTINGS.autoRefresh,
      repoFolders: ['/tmp/src'],
    });
  });

  it('reads a stored file with no theme, or an unknown one, as the default theme', () => {
    const { theme: _dropped, ...withoutTheme } = DEFAULT_SETTINGS;
    const old = mapStore({ settings: { ...withoutTheme, repoFolders: ['/tmp/src'] } });
    const unknown = mapStore({ settings: { ...DEFAULT_SETTINGS, theme: 'neon' } });

    expect(new PersistentSettingsStore(old, cipher()).get()).toMatchObject({
      theme: 'default',
      repoFolders: ['/tmp/src'],
    });
    expect(new PersistentSettingsStore(unknown, cipher()).get().theme).toBe('default');
  });

  it('persists the chosen theme for the next launch', () => {
    const kv = mapStore();
    new PersistentSettingsStore(kv, cipher()).update({ theme: 'future' });

    expect(new PersistentSettingsStore(kv, cipher()).get().theme).toBe('future');
  });

  it('persists the focus and the on-call settings for the next launch', () => {
    const kv = mapStore();
    const store = new PersistentSettingsStore(kv, cipher());
    store.update(settingsPatchSchema.parse({ focus: ['on-call', 'features'] }));
    store.update(settingsPatchSchema.parse({ onCall: { channels: ['#oncall-web'], teams: ['web'] } }));

    expect(new PersistentSettingsStore(kv, cipher()).get()).toMatchObject({
      focus: ['features', 'on-call'],
      onCall: { channels: ['oncall-web'], teams: ['web'] },
    });
  });

  it('persists the collapsed Intake groups for the next launch, in group order', () => {
    const kv = mapStore();
    new PersistentSettingsStore(kv, cipher()).update(
      settingsPatchSchema.parse({ collapsedGroups: ['rest', 'support', 'pinned'] }),
    );

    expect(new PersistentSettingsStore(kv, cipher()).get().collapsedGroups).toEqual(['pinned', 'support', 'rest']);
  });

  it('persists the ignored reviewers for the next launch, without a leading @', () => {
    const kv = mapStore();
    new PersistentSettingsStore(kv, cipher()).update(
      settingsPatchSchema.parse({ ignoredReviewers: [' @auto-approver ', 'release-bot[bot]'] }),
    );

    expect(new PersistentSettingsStore(kv, cipher()).get().ignoredReviewers).toEqual([
      'auto-approver',
      'release-bot[bot]',
    ]);
  });

  it('has no review channel on a new profile', () => {
    expect(new PersistentSettingsStore(mapStore(), cipher()).get().reviewChannel).toBe('');
  });

  it('persists the review channel without a leading #, and refuses a name Slack would not take', () => {
    const kv = mapStore();
    new PersistentSettingsStore(kv, cipher()).update(settingsPatchSchema.parse({ reviewChannel: ' #team-reviews ' }));
    expect(new PersistentSettingsStore(kv, cipher()).get().reviewChannel).toBe('team-reviews');

    expect(() => settingsPatchSchema.parse({ reviewChannel: 'team reviews' })).toThrow();
    expect(settingsPatchSchema.parse({ reviewChannel: '' })).toEqual({ reviewChannel: '' });
  });

  it.each([
    ['the PR request channel', { prRequestChannel: 'pr-requests', support: { channels: ['gg-devs'] } }, 'pr-requests'],
    [
      'the first review channel',
      { prRequestChannel: '', support: { channels: ['team-reviews', 'x'] } },
      'team-reviews',
    ],
    ['none, the default', { prRequestChannel: '', support: { channels: [] } }, ''],
  ])('reads the one review channel from a file with the two old settings: %s', (_label, old, expected) => {
    const kv = mapStore({ settings: { ...DEFAULT_SETTINGS, reviewChannel: undefined, ...old } });
    const store = new PersistentSettingsStore(kv, cipher());
    expect(store.get().reviewChannel).toBe(expected);
    expect(store.get()).not.toHaveProperty('support');
    expect(store.get()).not.toHaveProperty('prRequestChannel');
  });

  it('shows no pet until the owner picks one, keeps the pick, and clears it with null', () => {
    const kv = mapStore();
    expect(new PersistentSettingsStore(kv, cipher()).get().pet).toBeNull();

    new PersistentSettingsStore(kv, cipher()).update(settingsPatchSchema.parse({ pet: 'slirdy' }));
    expect(new PersistentSettingsStore(kv, cipher()).get().pet).toBe('slirdy');

    new PersistentSettingsStore(kv, cipher()).update(settingsPatchSchema.parse({ pet: null }));
    expect(new PersistentSettingsStore(kv, cipher()).get().pet).toBeNull();
    expect(() => settingsPatchSchema.parse({ pet: 'flicker' })).toThrow();
  });

  it('reads a pet saved before the slime, puppy and kitten, such as a VPet, as none', () => {
    const kv = mapStore({ settings: { setupDone: true, pet: 'flicker', theme: 'orchid' } });
    expect(new PersistentSettingsStore(kv, cipher()).get()).toMatchObject({ pet: null, theme: 'orchid' });
  });

  it('unlocks no pets on a new profile, and keeps the ones a key unlocked', () => {
    const kv = mapStore();
    expect(new PersistentSettingsStore(kv, cipher()).get().unlockedPets).toEqual([]);

    new PersistentSettingsStore(kv, cipher()).update({ unlockedPets: ['slosslady'], pet: 'slosslady' });
    expect(new PersistentSettingsStore(kv, cipher()).get()).toMatchObject({
      pet: 'slosslady',
      unlockedPets: ['slosslady'],
    });
  });

  it('reads a locked pet saved without its unlock as None', () => {
    const kv = mapStore({ settings: { setupDone: true, pet: 'slosslady', theme: 'orchid' } });
    expect(new PersistentSettingsStore(kv, cipher()).get()).toMatchObject({ pet: null, theme: 'orchid' });
  });

  it('drops an unlocked pet that is unknown or never locked, and reads a corrupt list as none unlocked', () => {
    const forged = mapStore({ settings: { setupDone: true, unlockedPets: ['dragon', 'slime', 'slosslady', 7] } });
    expect(new PersistentSettingsStore(forged, cipher()).get().unlockedPets).toEqual(['slosslady']);

    const corrupt = mapStore({ settings: { setupDone: true, pet: 'slosslady', unlockedPets: 'slosslady' } });
    expect(new PersistentSettingsStore(corrupt, cipher()).get()).toMatchObject({ pet: null, unlockedPets: [] });
  });

  it('lays the Factory out as a loop until the owner drags an area, and keeps where it was dropped', () => {
    const kv = mapStore();
    expect(new PersistentSettingsStore(kv, cipher()).get().factoryLayout).toEqual(DEFAULT_FACTORY_LAYOUT);

    const moved = { ...DEFAULT_FACTORY_LAYOUT, qa: { x: 0.4, y: 0.9 } };
    new PersistentSettingsStore(kv, cipher()).update(settingsPatchSchema.parse({ factoryLayout: moved }));
    expect(new PersistentSettingsStore(kv, cipher()).get().factoryLayout).toEqual(moved);

    expect(() => settingsPatchSchema.parse({ factoryLayout: { ...moved, qa: { x: 1.5, y: 0.5 } } })).toThrow();
    expect(() => settingsPatchSchema.parse({ factoryLayout: { qa: { x: 0.5, y: 0.5 } } })).toThrow();
  });

  it('puts back only the Factory areas a saved layout lost or placed off the floor', () => {
    const { shipped: _shipped, ...rest } = DEFAULT_FACTORY_LAYOUT;
    const saved = {
      ...rest,
      awaiting: { x: 0.3, y: 0.3 },
      qa: { x: 2, y: 0.5 },
      review: 'middle',
      gone: { x: 0, y: 0 },
    };
    const kv = mapStore({ settings: { setupDone: true, factoryLayout: saved } });

    expect(new PersistentSettingsStore(kv, cipher()).get().factoryLayout).toEqual({
      ...DEFAULT_FACTORY_LAYOUT,
      awaiting: { x: 0.3, y: 0.3 },
    });
    const broken = mapStore({ settings: { setupDone: true, factoryLayout: 'loop' } });
    expect(new PersistentSettingsStore(broken, cipher()).get().factoryLayout).toEqual(DEFAULT_FACTORY_LAYOUT);
  });

  it('shows every row button until the owner hides one, and keeps the choice', () => {
    const kv = mapStore();
    expect(new PersistentSettingsStore(kv, cipher()).get().rowControls).toEqual({
      bump: true,
      park: true,
      pin: true,
      snooze: true,
    });

    const hidden = { bump: false, park: true, pin: false, snooze: true };
    new PersistentSettingsStore(kv, cipher()).update(settingsPatchSchema.parse({ rowControls: hidden }));
    expect(new PersistentSettingsStore(kv, cipher()).get().rowControls).toEqual(hidden);

    expect(() => settingsPatchSchema.parse({ rowControls: { bump: false } })).toThrow();
  });

  it('shows every row button when the stored choice is corrupt', () => {
    const kv = mapStore({ settings: { ...DEFAULT_SETTINGS, rowControls: { bump: 'no' } } });
    expect(new PersistentSettingsStore(kv, cipher()).get().rowControls).toEqual(DEFAULT_SETTINGS.rowControls);
  });

  it('chimes for the Workspace until the owner turns it off, and keeps the choice, or the default when corrupt', () => {
    const kv = mapStore();
    expect(new PersistentSettingsStore(kv, cipher()).get().workspaceChime).toBe(true);
    new PersistentSettingsStore(kv, cipher()).update(settingsPatchSchema.parse({ workspaceChime: false }));
    expect(new PersistentSettingsStore(kv, cipher()).get().workspaceChime).toBe(false);

    const corrupt = mapStore({ settings: { ...DEFAULT_SETTINGS, workspaceChime: 'loud' } });
    expect(new PersistentSettingsStore(corrupt, cipher()).get().workspaceChime).toBe(true);
  });

  it('keeps Planning projects in ~/Documents/Sagelight Planning until the owner picks another folder', () => {
    const kv = mapStore();
    expect(new PersistentSettingsStore(kv, cipher()).get().planningFolder).toBe('~/Documents/Sagelight Planning');
    new PersistentSettingsStore(kv, cipher()).update(settingsPatchSchema.parse({ planningFolder: ' ~/plans ' }));
    expect(new PersistentSettingsStore(kv, cipher()).get().planningFolder).toBe('~/plans');
    expect(() => settingsPatchSchema.parse({ planningFolder: '  ' })).toThrow();

    const corrupt = mapStore({ settings: { ...DEFAULT_SETTINGS, planningFolder: 7 } });
    expect(new PersistentSettingsStore(corrupt, cipher()).get().planningFolder).toBe('~/Documents/Sagelight Planning');
  });

  it('shows Slack messages above 50% certainty until the owner says otherwise', () => {
    expect(new PersistentSettingsStore(mapStore(), cipher()).get().slackCertaintyThreshold).toBe(50);
  });

  it('persists the Slack confidence threshold, a whole number from 0 to 100', () => {
    const kv = mapStore();
    new PersistentSettingsStore(kv, cipher()).update(settingsPatchSchema.parse({ slackCertaintyThreshold: 70 }));
    expect(new PersistentSettingsStore(kv, cipher()).get().slackCertaintyThreshold).toBe(70);

    expect(() => settingsPatchSchema.parse({ slackCertaintyThreshold: 101 })).toThrow();
    expect(() => settingsPatchSchema.parse({ slackCertaintyThreshold: 2.5 })).toThrow();
    expect(settingsPatchSchema.parse({ slackCertaintyThreshold: 0 })).toEqual({ slackCertaintyThreshold: 0 });
  });

  it('ignores no reviewers on a new profile', () => {
    expect(new PersistentSettingsStore(mapStore(), cipher()).get().ignoredReviewers).toEqual([]);
  });

  it('reads a stored file without the newer settings as the defaults it was saved under', () => {
    const {
      focus: _focus,
      onCall: _onCall,
      collapsedGroups: _collapsed,
      reviewChannel: _review,
      ignoredReviewers: _ignored,
      terminalApp: _app,
      pickUpSkill: _skill,
      qaPrompt: _qa,
      repoFolders: _folders,
      multiRepoFolder: _multi,
      slackCertaintyThreshold: _threshold,
      setupDone: _setup,
      ...older
    } = LEGACY_DEFAULTS;
    const kv = mapStore({ settings: { ...older, workspaceMap: { PLAT: '/tmp/src' } } });

    expect(new PersistentSettingsStore(kv, cipher()).get()).toMatchObject({
      focus: [],
      collapsedGroups: [],
      reviewChannel: 'gg-devs',
      onCall: LEGACY_DEFAULTS.onCall,
      ignoredReviewers: ['wott-pr-approver'],
      terminalApp: 'herdr',
      pickUpSkill: '/personal_scripts:pick-up-ticket',
      repoFolders: ['~/git', '~/src', '~/git_personal'],
      slackCertaintyThreshold: 50,
      workspaceMap: { PLAT: '/tmp/src' },
    });
  });

  it('loads an older settings file, dropping the terminal settings and agentsDir and keeping the rest', () => {
    // Exactly what the app stored before Start moved to the owner's terminal app.
    const stored = {
      agentsDir: '/Users/you/git/agents',
      models: { fetch: 'claude-sonnet-5-5', rank: 'claude-opus-5-5' },
      projectsDir: '/Users/you/git',
      workspaceMap: { 'acme/web': '/Users/you/git/web' },
      autoRefresh: { free: 5, claude: null },
      notifications: true,
      customCommands: [{ label: 'lazygit', command: 'lazygit', args: [] }],
      theme: 'orchid',
      focus: ['features', 'support'],
      collapsedGroups: ['support', 'rest'],
      support: { channels: ['gg-devs'] },
      onCall: { channels: ['ask-grownups-growth-squad'], teams: ['growth'] },
      ignoredReviewers: ['wott-pr-approver'],
      sessionsEnabled: false,
    };
    const kv = mapStore({ settings: stored });
    const store = new PersistentSettingsStore(kv, cipher());

    const {
      support: _support,
      agentsDir: _agents,
      projectsDir: _projects,
      notifications: _notifications,
      customCommands: _commands,
      sessionsEnabled: _sessions,
      ...kept
    } = stored;
    const start = {
      multiRepoFolder: '~/git/multirepo_projects',
      reviewChannel: 'gg-devs',
      slackCertaintyThreshold: 50,
      terminalApp: 'herdr',
      pickUpSkill: '/personal_scripts:pick-up-ticket',
      qaPrompt: DEFAULT_SETTINGS.qaPrompt,
      repoFolders: ['~/git', '~/src', '~/git_personal'],
      pet: null,
      unlockedPets: [],
      factoryLayout: DEFAULT_FACTORY_LAYOUT,
      rowControls: { bump: true, park: true, pin: true, snooze: true },
      workspaceChime: true,
      planningFolder: '~/Documents/Sagelight Planning',
      priorities: { before: [], after: [] },
      statusTranslations: DEFAULT_SETTINGS.statusTranslations,
      setupDone: true,
    };
    const jira = { jira: { site: null, email: null } };
    expect(store.get()).toEqual({ ...kept, ...start, ...jira, hasApiKey: false, hasJiraToken: false });

    store.update({ theme: 'future' });
    expect(kv.data.get('settings')).toEqual({ ...kept, ...start, ...jira, theme: 'future' });
  });

  it("splits translations saved before Selected for Development, keeping the owner's own names", () => {
    const saved = {
      'to-do': ['Backlog', 'Open', 'Ready', 'Selected for Development', 'Ready for Dev', 'Refined'],
      'in-progress': ['Doing'],
      'in-review': ['Code Review'],
      'in-qa': ['QA'],
      done: ['Closed'],
      'wont-do': [],
      icebox: [],
    };
    const kv = mapStore({ settings: { ...DEFAULT_SETTINGS, statusTranslations: saved } });

    expect(new PersistentSettingsStore(kv, cipher()).get().statusTranslations).toEqual({
      ...saved,
      'to-do': ['Open', 'Refined', 'To Do'],
      selected: ['Ready', 'Ready for Dev'],
      'in-progress': ['Doing', 'In Development'],
    });
  });

  it('leaves To Do and In Development where the owner already put them when splitting', () => {
    const saved = {
      'to-do': ['Ready'],
      'in-progress': ['To Do'],
      'in-review': ['In Development'],
      'in-qa': [],
      done: [],
      'wont-do': [],
      icebox: [],
    };
    const kv = mapStore({ settings: { ...DEFAULT_SETTINGS, statusTranslations: saved } });

    expect(new PersistentSettingsStore(kv, cipher()).get().statusTranslations).toMatchObject({
      'to-do': [],
      selected: ['Ready'],
      'in-progress': ['To Do'],
      'in-review': ['In Development'],
    });
  });

  it('falls back to the defaults for each corrupt newer setting and keeps the rest', () => {
    const kv = mapStore({
      settings: {
        ...DEFAULT_SETTINGS,
        focus: ['naps'],
        collapsedGroups: 'rest',
        reviewChannel: 'two words',
        onCall: { channels: 'ops', teams: [] },
        ignoredReviewers: [''],
        terminalApp: 'warp',
        pickUpSkill: 'rm -rf ~',
        repoFolders: '/x',
        workspaceMap: { PLAT: '/x' },
      },
    });

    expect(new PersistentSettingsStore(kv, cipher()).get()).toMatchObject({
      focus: [],
      collapsedGroups: [],
      reviewChannel: DEFAULT_SETTINGS.reviewChannel,
      onCall: DEFAULT_SETTINGS.onCall,
      ignoredReviewers: DEFAULT_SETTINGS.ignoredReviewers,
      terminalApp: DEFAULT_SETTINGS.terminalApp,
      pickUpSkill: DEFAULT_SETTINGS.pickUpSkill,
      repoFolders: DEFAULT_SETTINGS.repoFolders,
      workspaceMap: { PLAT: '/x' },
    });
  });

  it('stores the API key encrypted and reports only that one is set', () => {
    const kv = mapStore();
    const store = new PersistentSettingsStore(kv, cipher());

    expect(store.setApiKey('sk-invented-123').hasApiKey).toBe(true);
    expect(JSON.stringify([...kv.data])).not.toContain('sk-invented-123');
    expect(new PersistentSettingsStore(kv, cipher()).getApiKey()).toBe('sk-invented-123');
    expect(new PersistentSettingsStore(kv, cipher()).get().hasApiKey).toBe(true);
  });

  it('clears the API key with null', () => {
    const store = new PersistentSettingsStore(mapStore(), cipher());
    store.setApiKey('sk-invented-123');

    expect(store.setApiKey(null).hasApiKey).toBe(false);
    expect(store.getApiKey()).toBeNull();
  });

  it('refuses to store an API key when the keychain is unavailable', () => {
    const kv = mapStore();
    const store = new PersistentSettingsStore(kv, cipher(false));

    expect(() => store.setApiKey('sk-invented-123')).toThrow(/keychain/);
    expect(kv.data.size).toBe(0);
    expect(store.get().hasApiKey).toBe(false);
  });

  it('stores the Jira token encrypted, apart from the Anthropic key', () => {
    const kv = mapStore();
    const store = new PersistentSettingsStore(kv, cipher());

    store.setJiraToken('tok-1');

    expect(store.get().hasJiraToken).toBe(true);
    expect(store.get().hasApiKey).toBe(false);
    expect(kv.data.get('jiraApiToken')).not.toBe('tok-1');
    expect(JSON.stringify([...kv.data])).not.toContain('tok-1');
    expect(store.getJiraToken()).toBe('tok-1');
    expect(new PersistentSettingsStore(kv, cipher()).getJiraToken()).toBe('tok-1');
  });

  it('clears the Jira token with null or blank', () => {
    const kv = mapStore();
    const store = new PersistentSettingsStore(kv, cipher());
    store.setJiraToken('tok-1');

    expect(store.setJiraToken('  ').hasJiraToken).toBe(false);
    expect(kv.data.has('jiraApiToken')).toBe(false);
    store.setJiraToken('tok-1');
    expect(store.setJiraToken(null).hasJiraToken).toBe(false);
    expect(store.getJiraToken()).toBeNull();
  });

  it('refuses to store the Jira token without the keychain', () => {
    const kv = mapStore();
    const store = new PersistentSettingsStore(kv, cipher(false));

    expect(() => store.setJiraToken('tok-1')).toThrow(
      'The OS keychain is not available, so the Jira token cannot be stored safely.',
    );
    expect(kv.data.size).toBe(0);
    expect(store.get().hasJiraToken).toBe(false);
  });

  it('keeps hasJiraToken across update()', () => {
    const store = new PersistentSettingsStore(mapStore(), cipher());
    store.setJiraToken('tok-1');

    expect(store.update({ theme: 'future' }).hasJiraToken).toBe(true);
  });

  it('normalizes jira.site and refuses other hosts', () => {
    const parsed = settingsPatchSchema.parse({ jira: { site: ' https://Acme.atlassian.net/ ', email: ' a@b.co ' } });
    expect(parsed.jira).toEqual({ site: 'https://acme.atlassian.net', email: 'a@b.co' });
    expect(() => settingsPatchSchema.parse({ jira: { site: 'http://acme.atlassian.net', email: null } })).toThrow();
    expect(() => settingsPatchSchema.parse({ jira: { site: 'https://evil.test', email: null } })).toThrow();
    expect(() => settingsPatchSchema.parse({ jira: { site: null, email: 'not-an-email' } })).toThrow();
    expect(settingsPatchSchema.parse({ jira: { site: '', email: '  ' } }).jira).toEqual({ site: null, email: null });
  });

  it('reads a settings file without jira as nulls', () => {
    const store = new PersistentSettingsStore(mapStore({ settings: { theme: 'orchid' } }), cipher());

    expect(store.get()).toMatchObject({ theme: 'orchid', jira: { site: null, email: null }, hasJiraToken: false });
  });

  it('keeps a stored Jira site and email, and drops a corrupt one', () => {
    const good = { jira: { site: 'https://acme.atlassian.net', email: 'a@b.co' } };
    expect(new PersistentSettingsStore(mapStore({ settings: good }), cipher()).get().jira).toEqual(good.jira);
    const bad = { jira: { site: 'https://evil.test', email: 'a@b.co' } };
    expect(new PersistentSettingsStore(mapStore({ settings: bad }), cipher()).get().jira).toEqual({
      site: null,
      email: null,
    });
  });

  it('notifies listeners of every change', () => {
    const store = new PersistentSettingsStore(mapStore(), cipher());
    const seen: AppSettings[] = [];
    store.onChanged((s) => seen.push(s));

    store.update({ terminalApp: 'iterm' });
    store.setApiKey('sk-invented-123');

    expect(seen.map((s) => [s.terminalApp, s.hasApiKey])).toEqual([
      ['iterm', false],
      ['iterm', true],
    ]);
  });
});

describe('settingsPatchSchema', () => {
  it('accepts a partial patch', () => {
    expect(settingsPatchSchema.parse({ autoRefresh: { free: null, claude: 60 } })).toEqual({
      autoRefresh: { free: null, claude: 60 },
    });
  });

  it('strips a leading # and spaces from channel and team names, and drops repeats', () => {
    const patch = { onCall: { channels: [' #ask-ops ', 'ask-web', '#ask-ops'], teams: ['#web ', 'growth'] } };

    expect(settingsPatchSchema.parse(patch)).toEqual({
      onCall: { channels: ['ask-ops', 'ask-web'], teams: ['web', 'growth'] },
    });
  });

  it('trims priorities and drops repeats, keeping an entry on both sides only before the algorithm', () => {
    const patch = {
      priorities: { before: [' Sentry alerts ', 'GG-1900 epic', 'Sentry alerts'], after: ['Docs', 'GG-1900 epic'] },
    };

    expect(settingsPatchSchema.parse(patch)).toEqual({
      priorities: { before: ['Sentry alerts', 'GG-1900 epic'], after: ['Docs'] },
    });
  });

  it('trims status translations, drops blanks and repeats, and keeps each name under the first status that has it', () => {
    const none = {
      'to-do': [],
      selected: [],
      'in-progress': [],
      'in-review': [],
      'in-qa': [],
      done: [],
      'wont-do': [],
      icebox: [],
    };
    const patch = {
      statusTranslations: {
        ...none,
        'in-progress': [' Doing ', '', 'doing', 'In Review'],
        'in-review': ['Code Review', 'DOING'],
      },
    };

    expect(settingsPatchSchema.parse(patch)).toEqual({
      statusTranslations: { ...none, 'in-progress': ['Doing'], 'in-review': ['Code Review'] },
    });
  });

  it('puts the focus in Features, Support, On-Call order whatever order it arrives in', () => {
    expect(settingsPatchSchema.parse({ focus: ['on-call', 'support', 'on-call'] })).toEqual({
      focus: ['support', 'on-call'],
    });
  });

  it.each([
    ['an unknown field', { hasApiKey: true }],
    ['an unknown focus', { focus: ['naps'] }],
    ['an unknown group', { collapsedGroups: ['own-prs'] }],
    ['a channel that is only #', { onCall: { channels: ['#'], teams: [] } }],
    ['on-call settings without teams', { onCall: { channels: ['ask-ops'] } }],
    ['a zero interval', { autoRefresh: { free: 0, claude: null } }],
    ['an empty model', { models: { fetch: '', rank: 'x' } }],
    ['an unknown theme', { theme: 'neon' }],
    ['an unknown terminal app', { terminalApp: 'warp' }],
    ['a skill without a slash', { pickUpSkill: 'pick-up-ticket' }],
    ['a skill with a space', { pickUpSkill: '/pick-up-ticket; rm -rf ~' }],
    ['an empty repo folder', { repoFolders: ['  '] }],
    ['a blank QA prompt', { qaPrompt: '   ' }],
    [
      'a status name with a quote',
      { statusTranslations: { ...DEFAULT_SETTINGS.statusTranslations, icebox: ['On "Ice"'] } },
    ],
    ['an unknown status', { statusTranslations: { ...DEFAULT_SETTINGS.statusTranslations, blocked: ['Stuck'] } }],
    ['a blank priority', { priorities: { before: ['  '], after: [] } }],
    ['priorities without an after list', { priorities: { before: ['Sentry alerts'] } }],
  ])('rejects %s', (_label, patch) => {
    expect(settingsPatchSchema.safeParse(patch).success).toBe(false);
  });
});
