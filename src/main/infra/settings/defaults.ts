import type { AppSettings } from '@shared/domain';
import { DEFAULT_STATUS_TRANSLATIONS } from '@shared/statuses';

export const DEFAULT_SETTINGS: AppSettings = {
  models: { fetch: 'claude-sonnet-5-5', rank: 'claude-opus-5-5' },
  terminalApp: 'herdr',
  // The owner's skill, under the folder Claude Code namespaces it by (~/.claude/commands/personal_scripts/).
  pickUpSkill: '/personal_scripts:pick-up-ticket',
  qaPrompt:
    'QA <TICKET> using the description as a guide on what needs to be satisfied. Prioritize production if possible. Let me know if you need credentials.',
  multiRepoFolder: '~/git/multirepo_projects',
  // #gg-devs (C0AD8RZAEM6): where the owner's team asks each other for reviews.
  reviewChannel: 'gg-devs',
  slackCertaintyThreshold: 50,
  repoFolders: ['~/git', '~/src', '~/git_personal'],
  workspaceMap: {},
  autoRefresh: { free: 5, claude: null },
  priorities: { before: [], after: [] },
  statusTranslations: DEFAULT_STATUS_TRANSLATIONS,
  theme: 'default',
  focus: [],
  collapsedGroups: [],
  // The owner asked for #ask-grownups-growth; the channel's real name has -squad on the end.
  onCall: { channels: ['ask-grownups-growth-squad'], teams: [] },
  // An org account that approves PRs on its own; the owner wants a person's approval before a PR reads as ready.
  ignoredReviewers: ['wott-pr-approver'],
  rowControls: { bump: true, park: true, pin: true, snooze: true },
  workspaceChime: true,
  planningFolder: '~/Documents/Sagelight Planning',
  pet: null,
  jira: { site: null, email: null },
  hasApiKey: false,
  hasJiraToken: false,
};
