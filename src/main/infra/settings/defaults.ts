import type { AppSettings } from '@shared/domain';

export const DEFAULT_SETTINGS: AppSettings = {
  models: { fetch: 'claude-sonnet-5-5', rank: 'claude-opus-5-5' },
  projectsDir: null,
  workspaceMap: {},
  autoRefresh: { free: 5, claude: null },
  notifications: true,
  customCommands: [],
  theme: 'default',
  focus: [],
  collapsedGroups: [],
  // #gg-devs (C0AD8RZAEM6): where the owner's team asks each other for reviews.
  support: { channels: ['gg-devs'] },
  // The owner asked for #ask-grownups-growth; the channel's real name has -squad on the end.
  onCall: { channels: ['ask-grownups-growth-squad'], teams: [] },
  // An org account that approves PRs on its own; the owner wants a person's approval before a PR reads as ready.
  ignoredReviewers: ['wott-pr-approver'],
  sessionsEnabled: false,
  hasApiKey: false,
};
