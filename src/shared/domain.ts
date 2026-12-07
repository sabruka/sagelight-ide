// Domain model shared by the main process and the renderer.
// Plain data only: everything here crosses the IPC boundary via structured clone.

declare const brand: unique symbol;
export type Brand<T, B extends string> = T & { readonly [brand]: B };

export type ItemId = Brand<string, 'ItemId'>; // `${kind}:${externalId}`
export type FeedbackId = Brand<string, 'FeedbackId'>;
export type TerminalId = Brand<string, 'TerminalId'>;
export type IsoDate = Brand<string, 'IsoDate'>;

export const itemId = (kind: ItemKind, externalId: string): ItemId => `${kind}:${externalId}` as ItemId;

// ---------- Inbox items ----------

export const ITEM_KINDS = ['jira', 'slack', 'github-pr', 'github-issue'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export type SourceId = 'jira' | 'slack' | 'github';

export type Horizon = 'short' | 'long';

export type MetadataValue = string | number | boolean | null;

export interface InboxItem {
  id: ItemId;
  kind: ItemKind;
  sourceId: SourceId;
  externalId: string;
  title: string;
  summary: string;
  url: string;
  /** Workspace-map key: GitHub `owner/repo` or Jira project key. Null for Slack. */
  workspaceKey: string | null;
  /** Source facts: priority, status, due date, channel, CI state, reply count... */
  metadata: Readonly<Record<string, MetadataValue>>;
  updatedAt: IsoDate;
  /** Hash of the fields that mean "something changed at the source". Drives dismiss-until-changed. */
  fingerprint: string;
}

export interface Ranking {
  rank: number; // 1-based, unique within a snapshot
  score: number; // 0-100
  horizon: Horizon;
  rationale: string;
}

export type RankedBy = 'claude' | 'heuristic';

// ---------- Owner feedback ----------

export type BumpDirection = 'up' | 'down';

export interface PriorityFeedback {
  id: FeedbackId;
  itemId: ItemId;
  itemSnapshot: Pick<InboxItem, 'kind' | 'title' | 'metadata'>;
  direction: BumpDirection;
  reason: string;
  createdAt: IsoDate;
  active: boolean;
}

// ---------- Local visibility (dismiss / snooze) ----------

export type ItemVisibility =
  | { state: 'active' }
  | { state: 'dismissed'; at: IsoDate; reason: string | null; fingerprint: string }
  | { state: 'snoozed'; at: IsoDate; until: IsoDate };

// ---------- Refresh / source status ----------

export type SourceStatus =
  | { state: 'idle' }
  | { state: 'running'; startedAt: IsoDate }
  | { state: 'ok'; finishedAt: IsoDate; count: number }
  | { state: 'error'; finishedAt: IsoDate; message: string }
  | { state: 'needs-setup'; hint: string };

export interface InboxEntry {
  item: InboxItem;
  ranking: Ranking;
  visibility: ItemVisibility;
  /** Active feedback for this item, newest first. */
  feedback: readonly PriorityFeedback[];
}

export interface InboxSnapshot {
  /** Sorted by current display order (ranking, then local bumps applied). Includes hidden entries. */
  entries: readonly InboxEntry[];
  sources: Readonly<Record<SourceId, SourceStatus>>;
  refreshing: boolean;
  lastRefreshedAt: IsoDate | null;
  rankedBy: RankedBy | null;
  /** Set when ranking fell back to the heuristic, explaining why. */
  rankingNotice: string | null;
}

// ---------- Agents ----------

export interface AgentDefinition {
  name: string;
  description: string;
  tools: readonly string[]; // empty = no tool restriction declared
  model: string | null;
  prompt: string;
}

export type AgentFile =
  | { valid: true; fileName: string; path: string; content: string; definition: AgentDefinition }
  | { valid: false; fileName: string; path: string; content: string; error: string };

/** Agent names the app itself relies on; seeded on first run. */
export const CORE_AGENTS = ['prioritizer', 'jira-scout', 'slack-scout'] as const;
export type CoreAgentName = (typeof CORE_AGENTS)[number];

// ---------- Terminals ----------

export type TerminalProfile =
  | { kind: 'shell' }
  | { kind: 'claude'; prompt?: string; agent?: string }
  | { kind: 'custom'; label: string; command: string; args: readonly string[] };

export interface TerminalSession {
  id: TerminalId;
  title: string;
  profile: TerminalProfile;
  cwd: string;
}

export type TerminalEvent =
  | { type: 'data'; id: TerminalId; data: string }
  | { type: 'exit'; id: TerminalId; exitCode: number };

// ---------- Settings ----------

export interface CustomCommand {
  label: string;
  command: string;
  args: readonly string[];
}

export interface AppSettings {
  /** Null = `<userData>/agents`. */
  agentsDir: string | null;
  models: { fetch: string; rank: string };
  /** `owner/repo` or Jira project key -> absolute folder path. */
  workspaceMap: Readonly<Record<string, string>>;
  customCommands: readonly CustomCommand[];
  /** Read-only view: whether an API key is stored in the keychain. */
  hasApiKey: boolean;
}

export type SettingsPatch = Partial<Omit<AppSettings, 'hasApiKey'>>;

export interface Prerequisite {
  id: 'claude' | 'gh';
  ok: boolean;
  detail: string;
  fixHint: string | null;
}
