import type { AppSettings } from '@shared/domain';

export const DEFAULT_SETTINGS: AppSettings = {
  agentsDir: null,
  models: { fetch: 'claude-sonnet-5-5', rank: 'claude-opus-5-5' },
  projectsDir: null,
  workspaceMap: {},
  autoRefresh: { free: 5, claude: null },
  notifications: true,
  customCommands: [],
  theme: 'default',
  focus: [],
  collapsedGroups: [],
  // The owner asked for #ask-grownups-growth; the channel's real name has -squad on the end.
  onCall: { channels: ['ask-grownups-growth-squad'], teams: [] },
  hasApiKey: false,
};
