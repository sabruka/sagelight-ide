import type { AppSettings } from '@shared/domain';
import { DEFAULT_FACTORY_LAYOUT } from '@shared/factory';
import { DEFAULT_STATUS_TRANSLATIONS } from '@shared/statuses';

/** What a new profile starts with: nothing that assumes the owner's team, tools or skills. */
export const DEFAULT_SETTINGS: AppSettings = {
  models: { fetch: 'claude-sonnet-5-5', rank: 'claude-opus-5-5' },
  // The built-in Workspace needs no other app installed.
  terminalApp: 'native',
  // Empty: Start runs the built-in pick-up prompt.
  pickUpSkill: '',
  qaPrompt:
    'QA <TICKET> using the description as a guide on what needs to be satisfied. Prioritize production if possible. Let me know if you need credentials.',
  multiRepoFolder: '~/git/multirepo_projects',
  reviewChannel: '',
  slackCertaintyThreshold: 50,
  repoFolders: ['~/git', '~/src'],
  workspaceMap: {},
  autoRefresh: { free: 5, claude: null },
  priorities: { before: [], after: [] },
  statusTranslations: DEFAULT_STATUS_TRANSLATIONS,
  theme: 'default',
  focus: [],
  collapsedGroups: [],
  onCall: { channels: [], teams: [] },
  ignoredReviewers: [],
  rowControls: { bump: true, park: true, pin: true, snooze: true },
  workspaceChime: true,
  planningFolder: '~/Documents/Sagelight Planning',
  pet: null,
  unlockedPets: [],
  factoryLayout: DEFAULT_FACTORY_LAYOUT,
  jira: { site: null, email: null },
  setupDone: false,
  hasApiKey: false,
  hasJiraToken: false,
};

/**
 * The defaults before first-run setup existed, which were the owner's own. A profile saved before then fills any
 * missing field from these, so nothing the owner sees changes value, and it counts as set up.
 */
export const LEGACY_DEFAULTS: AppSettings = {
  ...DEFAULT_SETTINGS,
  terminalApp: 'herdr',
  // The owner's skill, under the folder Claude Code namespaces it by (~/.claude/commands/personal_scripts/).
  pickUpSkill: '/personal_scripts:pick-up-ticket',
  // #gg-devs (C0AD8RZAEM6): where the owner's team asks each other for reviews.
  reviewChannel: 'gg-devs',
  repoFolders: ['~/git', '~/src', '~/git_personal'],
  // The owner asked for #ask-grownups-growth; the channel's real name has -squad on the end.
  onCall: { channels: ['ask-grownups-growth-squad'], teams: [] },
  // An org account that approves PRs on its own; the owner wants a person's approval before a PR reads as ready.
  ignoredReviewers: ['wott-pr-approver'],
  setupDone: true,
};
