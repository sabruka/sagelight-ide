// Domain model shared by the main process and the renderer.
// Plain data only: everything here crosses the IPC boundary via structured clone.

declare const brand: unique symbol;
export type Brand<T, B extends string> = T & { readonly [brand]: B };

export type ItemId = Brand<string, 'ItemId'>; // `${kind}:${externalId}`
export type FeedbackId = Brand<string, 'FeedbackId'>;
export type LaunchToken = Brand<string, 'LaunchToken'>;
export type IsoDate = Brand<string, 'IsoDate'>;

export const itemId = (kind: ItemKind, externalId: string): ItemId => `${kind}:${externalId}` as ItemId;

// ---------- Intake items ----------

export const ITEM_KINDS = ['jira', 'slack', 'github-pr', 'github-issue', 'alert'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

/** `alerts` covers Datadog monitors and incidents and Sentry issues for the owner's teams. */
export const SOURCE_IDS = ['jira', 'slack', 'github', 'alerts'] as const;
/**
 * Off: a refresh skips the Slack scan, and Intake hides Slack messages, the Slack chip and the Slack filter; messages
 * the owner adds still show. It was off while Slack review requests outranked all other work (README, "Slack is off").
 */
export const SLACK_SHOWN = false;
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
  | { state: 'ok'; finishedAt: IsoDate; count: number; notice?: string }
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
  /** When the owner added the item through the prompt bar; null for items only a source returned. Pins the row. */
  addedAt: IsoDate | null;
  /** The owner's own pin or unpin, overriding Intake's pinning; absent when they never pinned or unpinned it. */
  pin?: OwnerPin;
  /**
   * True once the owner has worked on the item: held it as a started ticket, or started Claude on it. Kept after the
   * ticket moves to someone else. Absent when they never have.
   */
  workedOn?: boolean;
}

/** The owner pinned (true) or unpinned (false) a row, at `at`. */
export interface OwnerPin {
  pinned: boolean;
  at: IsoDate;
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
export const CORE_AGENTS = [
  'prioritizer',
  'jira-scout',
  'slack-scout',
  'alert-scout',
  'launch-planner',
  'intake-assistant',
  'ticket-closer',
  'ticket-mover',
  'review-request-scout',
  'prd-reader',
  'planning-jira',
] as const;
export type CoreAgentName = (typeof CORE_AGENTS)[number];

// ---------- Launching Claude ----------

/**
 * The worker apps Start opens Claude in. Each manages its own Claude sessions and their status; Sagelight only asks
 * which ones are open, so it can offer Resume.
 */
export const TERMINAL_APPS = ['iterm', 'herdr', 'native'] as const;
export type TerminalApp = (typeof TERMINAL_APPS)[number];

/**
 * Why Claude starts on an item: the owner picks it up (Start), QAs a ticket that is In QA, reviews a PR someone asked
 * them to review, or answers the comments waiting on their own PR (Review Comments).
 */
export const LAUNCH_PURPOSES = ['pick-up', 'qa', 'review', 'review-comments'] as const;
export type LaunchPurpose = (typeof LAUNCH_PURPOSES)[number];

/**
 * A launch waiting for the owner to confirm the folder. Main keeps the prompt; the renderer only ever sends the
 * token back, so nothing it sends reaches Claude.
 */
export interface LaunchPlan {
  token: LaunchToken;
  itemId: ItemId;
  purpose: LaunchPurpose;
  title: string;
  /** The folder Claude would open in; null when none was found. */
  folder: string | null;
  /** `folder` with the home folder written as `~`. */
  folderLabel: string | null;
  /** Why this folder, or why none: one line. */
  why: string;
  app: TerminalApp;
  /**
   * Set when the item needs 2+ repos (`owner/repo`, sorted): `folder` is the multi-repo project folder linking them
   * all, or null with `canCreate` when none does yet.
   */
  project: { needed: string[]; canCreate: boolean } | null;
}

export interface LaunchResult {
  app: TerminalApp;
  title: string;
  folder: string;
}

/** The Claude sessions open in the worker app, by item: the purposes each was started for. */
export type OpenSessions = Readonly<Record<ItemId, readonly LaunchPurpose[]>>;

export interface ResumeResult {
  app: TerminalApp;
  title: string;
}

/**
 * What a Claude action (Start, QA, Review, Review Comments) did: sent its prompt into an open session as a new message,
 * switched to an open session it can't type into (Herdr, or an iTerm tab whose Claude it can't tell is ready) with the
 * prompt on the clipboard, or found the folder for a new session, which opens once the owner confirms it.
 */
export type ClaudeRun =
  | { kind: 'sent'; app: TerminalApp; title: string }
  | { kind: 'copied'; app: TerminalApp; title: string }
  | { kind: 'plan'; plan: LaunchPlan };

// ---------- Settings ----------

export const THEME_IDS = ['default', 'fantasy', 'future', 'orchid'] as const;
export type ThemeId = (typeof THEME_IDS)[number];

/** The kinds of work the owner can focus on. Intake shows the selected ones first, in this order. */
export const FOCUS_IDS = ['features', 'support', 'on-call'] as const;
export type FocusId = (typeof FOCUS_IDS)[number];

/** Intake's groups: one per selected focus, then everything else. */
export const INTAKE_GROUP_IDS = ['pinned', ...FOCUS_IDS, 'rest'] as const;
export type IntakeGroupId = (typeof INTAKE_GROUP_IDS)[number];

export interface OnCallSettings {
  /** Slack channel names without `#`; their unanswered messages count as on-call work. */
  channels: readonly string[];
  /** Datadog `team:` tags and Sentry teams whose alerts count as on-call work. */
  teams: readonly string[];
}

import type { FactoryLayout } from './factory';
import type { PetId } from './pets';
import type { StatusTranslations } from './statuses';

/** What the owner wants first (`before`) and last (`after`), in order, around the Basic Prioritization Algorithm. */
export interface Priorities {
  before: readonly string[];
  after: readonly string[];
}

/** Which of an Intake row's own buttons show. A hidden button's keyboard shortcut still works. */
export interface RowControls {
  /** Bump up and Bump down (u, d). */
  bump: boolean;
  /** Park (p). */
  park: boolean;
  /** Pin (P). */
  pin: boolean;
  /** Snooze (s). */
  snooze: boolean;
}

export interface AppSettings {
  models: { fetch: string; rank: string };
  /** Where Start opens Claude. */
  terminalApp: TerminalApp;
  /**
   * The skill Start runs on a Jira ticket, with the key after it, such as `/personal_scripts:pick-up-ticket`. Empty runs
   * Sagelight's built-in pick-up prompt instead.
   */
  pickUpSkill: string;
  /** What QA asks Claude on a ticket that is In QA. `<TICKET>` stands for the key. */
  qaPrompt: string;
  /** Where multi-repo project folders live (`~` allowed): one folder per project, a symlink per repo. */
  multiRepoFolder: string;
  /**
   * The team's Slack channel for PR reviews (name without `#`, or id); '' for none. Mark Ready for Review and Copy
   * Review Request Message write for it, and the Slack scout reads it for requests: others' asking the owner, and any
   * asking for review of a PR in Intake.
   */
  reviewChannel: string;
  /** Intake shows a Slack message only when its certainty (0–100) is higher than this. */
  slackCertaintyThreshold: number;
  /** Folders holding the owner's clones (`~` allowed). Start looks one level down for the repo that fits an item. */
  repoFolders: readonly string[];
  /** `owner/repo` or Jira project key -> the folder the owner picked for it. Start passes these to Claude as hints. */
  workspaceMap: Readonly<Record<string, string>>;
  /**
   * Auto-refresh intervals in minutes; null = manual only.
   * `free` covers model-free sources (GitHub via gh). `claude` covers Jira/Slack scouts plus re-ranking, which cost money.
   */
  autoRefresh: { free: number | null; claude: number | null };
  /**
   * The owner's priority list, around the Basic Prioritization Algorithm: an item that fits a `before` entry ranks above
   * everything the algorithm orders, one that fits an `after` entry below it, each in list order. Both empty = no list.
   */
  priorities: Priorities;
  /** Other Jira names for each status Sagelight acts on (Settings → Status translations). */
  statusTranslations: StatusTranslations;
  theme: ThemeId;
  /** Selected focuses, in FOCUS_IDS order; empty = no focus. */
  focus: readonly FocusId[];
  /** Intake groups the owner collapsed, in INTAKE_GROUP_IDS order. */
  collapsedGroups: readonly IntakeGroupId[];
  onCall: OnCallSettings;
  /**
   * GitHub logins whose approvals do not count, such as an auto-approver: a PR only they approved is not approved.
   * Matched ignoring case and a `[bot]` suffix.
   */
  ignoredReviewers: readonly string[];
  /** Settings → Intake row buttons: which buttons each row shows. */
  rowControls: RowControls;
  /** Settings → Workspace: a chime when a Space's Claude finishes or waits on the owner. */
  workspaceChime: boolean;
  /** Where Planning keeps one JSON file per project (`~` allowed). */
  planningFolder: string;
  /**
   * The pet in the window's corner and the Factory's workers; null shows none in the corner. A locked pet the owner has
   * not unlocked reads as null.
   */
  pet: PetId | null;
  /** The locked pets (LOCKED_PETS) a key has unlocked, in PET_IDS order. Only main adds to it, after checking the key. */
  unlockedPets: readonly PetId[];
  /** Where the owner dragged each of the Factory's areas. */
  factoryLayout: FactoryLayout;
  /** The one Jira Cloud site and the account email the REST API is called as; null until set. */
  jira: JiraSettings;
  /** False until first-run setup is finished or skipped; the window shows setup instead of the app while false. */
  setupDone: boolean;
  /** Read-only view: whether an API key is stored in the keychain. */
  hasApiKey: boolean;
  /** Read-only view: whether a Jira API token is stored in the keychain. */
  hasJiraToken: boolean;
}

export interface JiraSettings {
  /** Origin of the Jira Cloud site, such as `https://acme.atlassian.net`: lowercase, no trailing slash. */
  site: string | null;
  email: string | null;
}

/** A Jira Cloud site origin, as `jira.site` is stored. */
export const JIRA_SITE = /^https:\/\/[a-z0-9-]+\.atlassian\.net$/i;

/** What Settings → Test connection reports. */
export type JiraConnection = { ok: true; displayName: string } | { ok: false; message: string };

export type SettingsPatch = Partial<Omit<AppSettings, 'hasApiKey' | 'hasJiraToken'>>;

/** What the renderer may change directly: everything but the unlocked pets, which only a key adds to. */
export type OwnerSettingsPatch = Omit<SettingsPatch, 'unlockedPets'>;

/** What entering a pet key did: unlocked that pet and picked it, or nothing. */
export type PetUnlock = { ok: true; pet: PetId; settings: AppSettings } | { ok: false };

export interface Prerequisite {
  /** `claude`: Claude Code on PATH and logged in. `gh`: the GitHub CLI, logged in. `repos`: git repos in the repo folders. */
  id: 'claude' | 'gh' | 'repos';
  ok: boolean;
  detail: string;
  fixHint: string | null;
}

// ---------- Workspace Maintenance ----------

/** A git worktree Claude made in one of the owner's repos. */
export interface ClaudeWorktree {
  /** The main checkout it belongs to. */
  repo: string;
  path: string;
  branch: string | null;
  /** Its last checkout, commit or staging. */
  lastUsed: IsoDate;
  /** Null when du couldn't tell. */
  sizeBytes: number | null;
  /** Its folder is gone; git still lists it until pruned. */
  prunable: boolean;
}

/** A tab or Space open on a work item that is finished: closing it is safe housekeeping. */
export interface FinishedWindow {
  /** What `closeWindows` takes. Opaque. */
  id: string;
  app: TerminalApp;
  /** The tab or Space name: the ticket key, or `QA <key>`. */
  title: string;
  /** The item's title when Intake still has it. */
  itemTitle: string | null;
  /** Why it counts as finished: the ticket's status, "Parked", or "No longer in Intake". */
  reason: string;
}

export interface CloseWindowsResult {
  closed: string[];
  failed: { title: string; reason: string }[];
}

export interface WorktreeReport {
  worktrees: ClaudeWorktree[];
  totalBytes: number;
}

/** What a clear did: what it removed, what it left and why, and roughly how much space that freed. */
export interface ClearResult {
  removed: string[];
  skipped: { path: string; reason: string }[];
  freedBytes: number;
}

/** One session's or project's leftovers in Claude's temp folder. */
export interface TempEntry {
  path: string;
  lastUsed: IsoDate;
  sizeBytes: number | null;
}

export interface TempReport {
  /** Claude's temp folder, such as /private/tmp/claude-501; null when there is none. */
  folder: string | null;
  entries: TempEntry[];
  totalBytes: number;
}

/** One line of `docker system df`. Sizes as Docker prints them, such as "52.01GB". */
export interface DockerUsageRow {
  type: string;
  total: number;
  active: number;
  size: string;
  reclaimable: string;
}

export type DockerReport = { available: true; rows: DockerUsageRow[] } | { available: false; reason: string };

// ---------- Workspace ----------

/** What a Workspace Claude is doing, from its hook events: `ended` once its process is gone. */
export type AgentState = 'idle' | 'working' | 'waiting' | 'done' | 'ended';

export interface WorkspaceTab {
  /** The terminal's id. */
  id: string;
  kind: 'claude' | 'shell';
  title: string;
  /** Its process still runs. */
  alive: boolean;
}

/** One Start's Claude, in its folder, with the shells the owner opened beside it. */
export interface WorkspaceSpace {
  id: string;
  name: string;
  folder: string;
  agent: AgentState;
  /** Claude can be reopened on its conversation with `claude --resume`. */
  resumable: boolean;
  tabs: WorkspaceTab[];
  /** The Intake item Start opened it for; absent on a Space from before Spaces kept it. */
  itemId?: ItemId;
}

export interface WorkspaceSnapshot {
  spaces: WorkspaceSpace[];
}

/** Someone with a ticket on a sprint board, as Jira names them: who Move to In QA and Assign can hand a ticket to. */
export interface SprintPerson {
  accountId: string;
  displayName: string;
}
