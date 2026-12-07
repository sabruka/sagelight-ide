// Domain model shared by the main process and the renderer.
// Plain data only: everything here crosses the IPC boundary via structured clone.

declare const brand: unique symbol;
export type Brand<T, B extends string> = T & { readonly [brand]: B };

export type ItemId = Brand<string, 'ItemId'>; // `${kind}:${externalId}`
export type FeedbackId = Brand<string, 'FeedbackId'>;
export type TerminalId = Brand<string, 'TerminalId'>;
export type IsoDate = Brand<string, 'IsoDate'>;

export const itemId = (kind: ItemKind, externalId: string): ItemId => `${kind}:${externalId}` as ItemId;

// ---------- Intake items ----------

export const ITEM_KINDS = ['jira', 'slack', 'github-pr', 'github-issue', 'alert'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

/** `alerts` covers Datadog monitors and incidents and Sentry issues for the owner's teams. */
export const SOURCE_IDS = ['jira', 'slack', 'github', 'alerts'] as const;
export type SourceId = (typeof SOURCE_IDS)[number];

export type Horizon = 'short' | 'long';

export type MetadataValue = string | number | boolean | null;

export interface IntakeItem {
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
  itemSnapshot: Pick<IntakeItem, 'kind' | 'title' | 'metadata'>;
  direction: BumpDirection;
  reason: string;
  createdAt: IsoDate;
  active: boolean;
}

// ---------- Local visibility (dismiss / snooze) ----------

/** Parked = set aside until the item changes at its source (its fingerprint moves). */
export type ItemVisibility =
  | { state: 'active' }
  | { state: 'parked'; at: IsoDate; reason: string | null; fingerprint: string }
  | { state: 'snoozed'; at: IsoDate; until: IsoDate };

// ---------- Refresh / source status ----------

export type SourceStatus =
  | { state: 'idle' }
  | { state: 'running'; startedAt: IsoDate }
  | { state: 'ok'; finishedAt: IsoDate; count: number }
  | { state: 'error'; finishedAt: IsoDate; message: string }
  | { state: 'needs-setup'; hint: string };

export interface IntakeEntry {
  item: IntakeItem;
  ranking: Ranking;
  visibility: ItemVisibility;
  /** Active feedback for this item, newest first. */
  feedback: readonly PriorityFeedback[];
  /** True when the item was parked and came back because it changed at its source; cleared when the owner acts on it. */
  changedSincePark: boolean;
}

export interface IntakeSnapshot {
  /** Sorted by current display order (ranking, then local bumps applied). Includes hidden entries. */
  entries: readonly IntakeEntry[];
  sources: Readonly<Record<SourceId, SourceStatus>>;
  refreshing: boolean;
  lastRefreshedAt: IsoDate | null;
  rankedBy: RankedBy | null;
  /** Set when ranking fell back to the heuristic, explaining why. */
  rankingNotice: string | null;
}

// ---------- Pull requests ----------

/** GitHub's merge methods, in the order Sagelight offers them. */
export const MERGE_METHODS = ['squash', 'merge', 'rebase'] as const;
export type MergeMethod = (typeof MERGE_METHODS)[number];

/** A PR item's `mergeMethods` metadata ("squash,merge") as methods, in MERGE_METHODS order. */
export function allowedMergeMethods(value: MetadataValue | undefined): MergeMethod[] {
  const listed = typeof value === 'string' ? value.split(',') : [];
  return MERGE_METHODS.filter((method) => listed.includes(method));
}

/** A PR item's `approvedBy` metadata ("alice,bob") as logins whose latest review approves. */
export function approvers(value: MetadataValue | undefined): string[] {
  return typeof value === 'string' ? value.split(',').filter(Boolean) : [];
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

/** Agent names the app itself relies on; each has a file in `resources/agents`. */
export const CORE_AGENTS = ['prioritizer', 'jira-scout', 'slack-scout', 'alert-scout'] as const;
export type CoreAgentName = (typeof CORE_AGENTS)[number];

// ---------- Terminals ----------

export type TerminalProfile =
  | { kind: 'shell' }
  | { kind: 'claude'; prompt?: string; agent?: string; resumeSessionId?: string }
  | { kind: 'custom'; label: string; command: string; args: readonly string[] };

/** Hand-offs give an item to a Claude session that works on its own. */
export const HANDOFF_KINDS = ['investigate'] as const;
export type HandoffKind = (typeof HANDOFF_KINDS)[number];

/** Final status lines a Claude session started by Sagelight is asked to end with (`done: ...`). */
export const STATUS_LINE_PREFIXES = ['done', 'blocked', 'needs-decision', 'failed', 'quiet'] as const;
export type StatusLinePrefix = (typeof STATUS_LINE_PREFIXES)[number];

export type SessionStatus =
  | { state: 'working' }
  | { state: 'needs-you'; why: string } // permission prompt or waiting for input
  | { state: 'stopped'; outcome: StatusLinePrefix | null; line: string | null } // Claude turn ended
  | { state: 'exited'; exitCode: number };

export interface TerminalSession {
  id: TerminalId;
  title: string;
  profile: TerminalProfile;
  cwd: string;
  status: SessionStatus;
  startedAt: IsoDate;
  /** The Intake item this session works on, if any. */
  itemId: ItemId | null;
  handoff: HandoffKind | null;
  /** Claude Code's own session id, once known (from hooks); enables resume. */
  claudeSessionId: string | null;
}

/** A finished Claude session that can be resumed with `claude --resume`. */
export interface PastSession {
  claudeSessionId: string;
  title: string;
  cwd: string;
  itemId: ItemId | null;
  handoff: HandoffKind | null;
  endedAt: IsoDate;
  lastStatus: SessionStatus;
}

export type TerminalEvent =
  | { type: 'created'; session: TerminalSession }
  | { type: 'data'; id: TerminalId; data: string }
  | { type: 'status'; id: TerminalId; status: SessionStatus; claudeSessionId: string | null }
  | { type: 'exit'; id: TerminalId; exitCode: number }
  | { type: 'closed'; id: TerminalId } // its tab closed: the session is gone
  | { type: 'focus'; id: TerminalId }; // the owner clicked an alert for this session

/** The terminal window, which holds one tab per session. Closing it only hides it; its sessions keep running. */
export interface TerminalWindowState {
  visible: boolean;
  sessions: number;
}

// ---------- Settings ----------

export interface CustomCommand {
  label: string;
  command: string;
  args: readonly string[];
}

export const THEME_IDS = ['default', 'fantasy', 'future', 'orchid'] as const;
export type ThemeId = (typeof THEME_IDS)[number];

/** The kinds of work the owner can focus on. Intake shows the selected ones first, in this order. */
export const FOCUS_IDS = ['features', 'support', 'on-call'] as const;
export type FocusId = (typeof FOCUS_IDS)[number];

/** Intake's groups: one per selected focus, then everything else. */
export const INTAKE_GROUP_IDS = [...FOCUS_IDS, 'rest'] as const;
export type IntakeGroupId = (typeof INTAKE_GROUP_IDS)[number];

export interface OnCallSettings {
  /** Slack channel names without `#`; their unanswered messages count as on-call work. */
  channels: readonly string[];
  /** Datadog `team:` tags and Sentry teams whose alerts count as on-call work. */
  teams: readonly string[];
}

export interface SupportSettings {
  /** Slack channel names (without `#`) or ids; their requests for a review count as support work. */
  channels: readonly string[];
}

export interface AppSettings {
  models: { fetch: string; rank: string };
  /** Folder holding the owner's clones; `<projectsDir>/<repo>` is tried before asking for a folder. */
  projectsDir: string | null;
  /** `owner/repo` or Jira project key -> absolute folder path. */
  workspaceMap: Readonly<Record<string, string>>;
  /**
   * Auto-refresh intervals in minutes; null = manual only.
   * `free` covers model-free sources (GitHub via gh). `claude` covers Jira/Slack scouts plus re-ranking, which cost money.
   */
  autoRefresh: { free: number | null; claude: number | null };
  /** OS notifications and Dock/taskbar badge for sessions that need the owner. */
  notifications: boolean;
  customCommands: readonly CustomCommand[];
  theme: ThemeId;
  /** Selected focuses, in FOCUS_IDS order; empty = no focus. */
  focus: readonly FocusId[];
  /** Intake groups the owner collapsed, in INTAKE_GROUP_IDS order. */
  collapsedGroups: readonly IntakeGroupId[];
  support: SupportSettings;
  onCall: OnCallSettings;
  /**
   * GitHub logins whose approvals do not count, such as an auto-approver: a PR only they approved is not approved.
   * Matched ignoring case and a `[bot]` suffix.
   */
  ignoredReviewers: readonly string[];
  /**
   * Start, Hand off and the terminal window. Hidden for now (owner, 2026-12-07) until a Work tab gives sessions a home;
   * there is no switch in Settings, so it is off unless settings.json says otherwise.
   */
  sessionsEnabled: boolean;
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
