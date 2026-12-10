import type { SprintPerson } from '@shared/domain';
// Ports: the interfaces domain services depend on (dependency inversion).
// Concrete adapters live in src/main/infra and are wired only in src/main/composition.ts.

import type { FlowStep, MoveTarget } from '@shared/statuses';
import type {
  AgentDefinition,
  AgentFile,
  AppSettings,
  CoreAgentName,
  FeedbackId,
  IntakeItem,
  IsoDate,
  ItemId,
  ItemVisibility,
  LaunchPurpose,
  MergeMethod,
  OwnerPin,
  PriorityFeedback,
  RankedBy,
  Ranking,
  SettingsPatch,
  SourceId,
  SourceStatus,
} from '../../shared/domain';
import type {
  EpicFacts,
  EpicMatch,
  PlanProject,
  PlanProjectSummary,
  PlanProjectView,
  PrdFacts,
  RfcFacts,
} from '../../shared/planning';
import type { PullRequest } from './pull-requests';
import type { Ticket } from './tickets';

// ---------- Sources ----------

/** Thrown by an ItemSource when it cannot run until the owner configures something. */
export class SourceNeedsSetupError extends Error {
  constructor(readonly hint: string) {
    super(hint);
    this.name = 'SourceNeedsSetupError';
  }
}

/**
 * Contract (Liskov): resolve with normalized items whose `sourceId` equals `id`,
 * or reject with an Error (SourceNeedsSetupError when owner action is required).
 * Must honour `signal`.
 */
export interface ItemSource {
  readonly id: SourceId;
  fetch(signal: AbortSignal): Promise<IntakeItem[]>;
  /**
   * Reads one of this source's items again, on its own: the fresh copy with the same id, or null when it no longer
   * needs the owner (merged, closed, answered, resolved). Rejects when the source cannot say.
   */
  fetchOne(item: IntakeItem, signal: AbortSignal): Promise<IntakeItem | null>;
  /** A line the source's chip shows beside its count, e.g. that a cheaper path was unavailable; null when none. */
  notice?(): string | null;
}

/** Re-reads items already in Intake without a model call, on the free auto-refresh. */
export interface KnownItemRefresher {
  readonly sourceId: SourceId;
  /** False when it cannot run now (not configured): the free refresh leaves this source alone. */
  available(): boolean;
  /** Fresh copies by id; null for an item that leaves. Items it leaves out of the map stay as they are. */
  refresh(items: readonly IntakeItem[], signal: AbortSignal): Promise<ReadonlyMap<ItemId, IntakeItem | null>>;
}

// ---------- Ranking ----------

export interface RankingResult {
  rankings: ReadonlyMap<ItemId, Ranking>;
  rankedBy: RankedBy;
}

/** Contract: return exactly one Ranking per input item, with ranks 1..n unique. */
export interface Prioritizer {
  rank(
    items: readonly IntakeItem[],
    feedback: readonly PriorityFeedback[],
    signal: AbortSignal,
  ): Promise<RankingResult>;
}

/** Read access to the items in Intake, for areas that act on items (Start, hand-offs, PR merges). */
export interface ItemLookup {
  get(itemId: ItemId): IntakeItem | null;
}

// ---------- Jira tickets ----------

/** Sagelight's writes to Jira, each run only after the owner confirms. Callers check the ticket with `closableTicket`. */
export interface TicketActions {
  /** Posts `comment` on the ticket, then moves it to Won't Do. Rejects with Jira's error. */
  closeWontDo(ticket: Ticket, comment: string, signal: AbortSignal): Promise<void>;
  /**
   * Moves the ticket to In Review, In QA or Done, or what its board calls it, then assigns it to `assignee` when given:
   * `null` clears the assignee, `undefined` leaves it alone. Rejects with Jira's error.
   */
  moveTicket(ticket: Ticket, to: MoveTarget, signal: AbortSignal, assignee?: SprintPerson | null): Promise<void>;
  /**
   * Moves the ticket one step along the flow, forward or back, through the Jira API only. Rejects when the API is not
   * set up for the ticket's site, or with Jira's error.
   */
  stepTicket(ticket: Ticket, to: FlowStep, signal: AbortSignal): Promise<void>;
  /** Assigns the ticket to `assignee`, or to nobody when `null`, and changes nothing else. Rejects with Jira's error. */
  assignTicket(ticket: Ticket, assignee: SprintPerson | null, signal: AbortSignal): Promise<void>;
  /** Everyone assigned an issue on the ticket's sprint board (`sprint`, else its project's open sprints), by name. */
  sprintPeople(ticket: Ticket, sprint: string | null, signal: AbortSignal): Promise<SprintPerson[]>;
}

// ---------- Pull requests ----------

/**
 * Sagelight's writes to GitHub, each run only after the owner clicks and confirms. Callers check first, with
 * `mergeablePullRequest` and `closablePullRequest`, that the owner may ask for this one. Rejects with GitHub's error.
 */
/** Where a GitHub PR stands for the owner's review, read when a Slack message asks for one. */
export interface PullRequestReviewState {
  /** Not merged or closed. */
  open: boolean;
  /** A person's latest review approves it; reviewers the owner ignores do not count. */
  approved: boolean;
  /** The owner has left a review of any kind. */
  reviewedByOwner: boolean;
  /** GitHub asks the owner, by name, for a review (a team request does not count). */
  ownerRequested: boolean;
}

export interface PullRequestReviewLookup {
  /** Null when GitHub cannot say (no access, no such PR, gh missing): the Slack message then stays. */
  reviewState(url: string, signal: AbortSignal): Promise<PullRequestReviewState | null>;
}

export interface PullRequestActions {
  merge(pr: PullRequest, method: MergeMethod, signal: AbortSignal): Promise<void>;
  /** Closes without merging, posting `comment` on the PR when given. The branch stays. */
  close(pr: PullRequest, signal: AbortSignal, comment?: string): Promise<void>;
  /** Takes a draft out of draft. */
  markReady(pr: PullRequest, signal: AbortSignal): Promise<void>;
}

/** One copy: rich text for apps that paste formatting (Slack keeps the link), plain text for the rest. */
export interface ClipboardContent {
  text: string;
  html: string;
}

/** The system clipboard, replaced by a file in end-to-end tests so a run never overwrites the owner's. */
export interface Clipboard {
  write(content: ClipboardContent): Promise<void>;
}

// ---------- Persistence ----------

export interface StoredRefresh {
  finishedAt: IsoDate;
  rankedBy: RankedBy;
  rankingNotice: string | null;
  items: readonly IntakeItem[];
  rankings: ReadonlyMap<ItemId, Ranking>;
  sources: Readonly<Record<SourceId, SourceStatus>>;
}

export interface IntakeRepository {
  saveRefresh(refresh: StoredRefresh): void;
  loadLatestRefresh(): StoredRefresh | null;
  /** Persist the local display order (after bumps) for the latest refresh. */
  saveDisplayOrder(order: readonly ItemId[]): void;
  loadDisplayOrder(): readonly ItemId[] | null;
}

export interface FeedbackReader {
  list(): readonly PriorityFeedback[];
  listActive(limit: number): readonly PriorityFeedback[];
}

export interface FeedbackWriter {
  add(feedback: PriorityFeedback): void;
  setActive(id: FeedbackId, active: boolean): void;
  remove(id: FeedbackId): void;
}

export type FeedbackStore = FeedbackReader & FeedbackWriter;

export interface ItemStateStore {
  get(itemId: ItemId): ItemVisibility;
  all(): ReadonlyMap<ItemId, ItemVisibility>;
  set(itemId: ItemId, visibility: Exclude<ItemVisibility, { state: 'active' }>): void;
  clear(itemId: ItemId): void;
}

/** Items the owner added through the prompt bar, kept until removed. */
export interface AddedItemStore {
  /** Oldest first. */
  all(): { item: IntakeItem; addedAt: IsoDate }[];
  /** An item already added takes the new copy and keeps when it was first added. */
  add(items: readonly IntakeItem[], at: IsoDate): void;
  remove(itemId: ItemId): void;
}

// ---------- Agents ----------

/** The agent files the app runs: the ones in `resources/agents`. */
export interface AgentCatalog {
  list(): readonly AgentFile[];
  /** The parsed definition of a core agent. Throws when its file is missing or invalid. */
  core(name: CoreAgentName): AgentDefinition;
  /** Valid, non-core agents, for passing to SDK queries as delegatable sub-agents. */
  extras(): readonly AgentDefinition[];
}

// ---------- Claude runtime ----------

export interface StructuredQuery {
  systemPrompt: string;
  prompt: string;
  model: string;
  /** Tool allow-list (wildcards allowed). Empty = no tools. */
  allowedTools: readonly string[];
  /** JSON Schema the final answer must satisfy. */
  schema: Record<string, unknown>;
  subagents?: readonly AgentDefinition[];
  /**
   * When set, every tool call must also pass this check, or it is denied before any permission rule (the owner's own
   * allow rules included) can let it through. For runs that write.
   */
  canUseTool?: (toolName: string, input: Record<string, unknown>) => boolean;
  maxTurns: number;
  signal: AbortSignal;
}

/** Runs one Claude query and returns its structured output (unvalidated: callers parse it). */
export interface ClaudeRunner {
  runStructured(query: StructuredQuery): Promise<unknown>;
}

// ---------- Launching Claude ----------

/** A git repo on the owner's machine. */
export interface LocalRepo {
  folder: string;
  name: string;
  /** `owner/repo` from the `origin` remote, or null. */
  origin: string | null;
}

/** A multi-repo project folder (`settings.multiRepoFolder`): the repos it links, and whatever notes it holds. */
export interface ProjectFolderInfo {
  folder: string;
  name: string;
  /** `owner/repo` of each repo it links, sorted. */
  repos: readonly string[];
}

export interface LaunchAdviceRequest {
  item: IntakeItem;
  purpose: LaunchPurpose;
  repos: readonly LocalRepo[];
  /** The owner's multi-repo project folders; the owner would rather work in one of these when it fits. */
  projects: readonly ProjectFolderInfo[];
  /** Folders the owner picked before, by workspace key (`settings.workspaceMap`). */
  savedFolders: Readonly<Record<string, string>>;
  /** Whether to write the session's opening prompt (Slack, where there is no skill to run). */
  wantsPrompt: boolean;
}

export interface LaunchAdvice {
  /**
   * The request's repo and project folders that fit, best first, project folders ahead of repos: one, several for
   * work that spans repos, or none.
   */
  folders: string[];
  why: string;
  /** The opening prompt, when asked for; null otherwise or when it could not write one. */
  prompt: string | null;
}

/** Contract: every `folders` entry is one of `request.repos`' or `request.projects`' folders. Rejects when Claude cannot run. */
export interface LaunchAdvisor {
  advise(request: LaunchAdviceRequest, signal: AbortSignal): Promise<LaunchAdvice>;
}

// ---------- Settings / platform ----------

export interface SettingsStore {
  get(): AppSettings;
  update(patch: SettingsPatch): AppSettings;
  setApiKey(key: string | null): AppSettings;
  /** Decrypted key for Claude calls; null when unset. Never sent to the renderer. */
  getApiKey(): string | null;
  setJiraToken(token: string | null): AppSettings;
  /** Decrypted Jira API token; null when unset. Never sent to the renderer. */
  getJiraToken(): string | null;
}

export interface Clock {
  now(): Date;
}

/** The owner's pin or unpin of each item, latest wins: it overrides Intake's own pinning either way. */
/** Every item the owner has worked on, kept after it stops being theirs. */
export interface WorkedOnStore {
  /** Keeps the first time for an item already recorded. */
  add(itemIds: readonly ItemId[], at: IsoDate): void;
  all(): ReadonlySet<ItemId>;
}

export interface PinStore {
  set(itemId: ItemId, pinned: boolean, at: IsoDate): void;
  all(): ReadonlyMap<ItemId, OwnerPin>;
}

/** One ask in the review channel: the PR's GitHub link, when, and the Slack message's own link when Slack gave one. */
export interface ReviewRequest {
  url: string;
  at: IsoDate;
  messageUrl: string | null;
}

/** When the review channel last asked for review of each PR, by its GitHub link (`https://github.com/o/r/pull/7`). */
export interface ReviewRequestLog {
  /** Keeps the latest ask per PR, with that ask's message link. */
  record(requests: readonly ReviewRequest[]): void;
  latest(): ReadonlyMap<string, Omit<ReviewRequest, 'url'>>;
}

// ---------- Planning ----------

/** Planning projects, one JSON file each in the planning folder. */
export interface PlanningStore {
  /** The folder, `~` expanded. */
  folder(): string;
  /** Every readable project file, by title. A file that is not a project is skipped. */
  list(): PlanProjectSummary[];
  load(id: string): PlanProjectView | null;
  /**
   * Saves under `<EPIC>_<snake_case_title>.json` (numbered when another project holds that name), removing the old file
   * when the name changed. Returns the file name.
   */
  save(project: PlanProject): string;
  /** False when there was no such project. */
  remove(id: string): boolean;
}

/** Where Planning reads a project's documents and epic, and writes a new epic. Each rejects with the source's error. */
export interface PlanningSources {
  /** The PRD (a Google Doc), read by Claude through the owner's Google Drive connector. */
  readPrd(url: string, signal: AbortSignal): Promise<PrdFacts>;
  /** The RFC (a Confluence page), read through the Atlassian REST API. */
  readRfc(url: string, signal: AbortSignal): Promise<RfcFacts>;
  /** The epic and its child tickets: the Jira API, Claude when the API is not available. */
  readEpic(key: string, signal: AbortSignal): Promise<EpicFacts>;
  /** Epics whose text matches, best first. */
  searchEpics(text: string, signal: AbortSignal): Promise<EpicMatch[]>;
  /** Creates an epic in the Jira project. */
  createEpic(input: { summary: string; projectKey: string }, signal: AbortSignal): Promise<EpicMatch>;
}
