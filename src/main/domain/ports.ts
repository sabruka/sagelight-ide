// Ports: the interfaces domain services depend on (dependency inversion).
// Concrete adapters live in src/main/infra and are wired only in src/main/composition.ts.

import type {
  AgentDefinition,
  AgentFile,
  AppSettings,
  CoreAgentName,
  FeedbackId,
  InboxItem,
  IsoDate,
  ItemId,
  ItemVisibility,
  MergeMethod,
  PriorityFeedback,
  RankedBy,
  Ranking,
  SettingsPatch,
  SourceId,
  SourceStatus,
  TerminalEvent,
  TerminalId,
  TerminalProfile,
  TerminalSession,
} from '../../shared/domain';
import type { PullRequest } from './pull-requests';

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
  fetch(signal: AbortSignal): Promise<InboxItem[]>;
}

// ---------- Ranking ----------

export interface RankingResult {
  rankings: ReadonlyMap<ItemId, Ranking>;
  rankedBy: RankedBy;
}

/** Contract: return exactly one Ranking per input item, with ranks 1..n unique. */
export interface Prioritizer {
  rank(items: readonly InboxItem[], feedback: readonly PriorityFeedback[], signal: AbortSignal): Promise<RankingResult>;
}

/** Read access to the current inbox, for areas that act on items (terminals, hand-offs). */
export interface ItemLookup {
  get(itemId: ItemId): InboxItem | null;
}

// ---------- Pull requests ----------

/**
 * Sagelight's writes to GitHub, each run only after the owner clicks and confirms. Callers check first, with
 * `mergeablePullRequest` and `closablePullRequest`, that the owner may ask for this one. Rejects with GitHub's error.
 */
export interface PullRequestActions {
  merge(pr: PullRequest, method: MergeMethod, signal: AbortSignal): Promise<void>;
  /** Closes without merging: no comment, and the branch stays. */
  close(pr: PullRequest, signal: AbortSignal): Promise<void>;
}

// ---------- Persistence ----------

export interface StoredRefresh {
  finishedAt: IsoDate;
  rankedBy: RankedBy;
  rankingNotice: string | null;
  items: readonly InboxItem[];
  rankings: ReadonlyMap<ItemId, Ranking>;
  sources: Readonly<Record<SourceId, SourceStatus>>;
}

export interface InboxRepository {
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

// ---------- Agents ----------

export interface AgentCatalog {
  list(): readonly AgentFile[];
  /** The parsed definition of a core agent; falls back to the bundled default if the owner's file is missing or invalid. */
  core(name: CoreAgentName): AgentDefinition;
  /** Valid, non-core agents, for passing to SDK queries as delegatable sub-agents. */
  extras(): readonly AgentDefinition[];
  onChanged(listener: (agents: readonly AgentFile[]) => void): () => void;
}

export interface AgentFileStore {
  readonly dir: string;
  save(fileName: string, content: string): AgentFile;
  remove(fileName: string): void;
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
  maxTurns: number;
  signal: AbortSignal;
}

/** Runs one Claude query and returns its structured output (unvalidated: callers parse it). */
export interface ClaudeRunner {
  runStructured(query: StructuredQuery): Promise<unknown>;
}

// ---------- Terminals ----------

export interface SpawnSpec {
  profile: TerminalProfile;
  cwd: string;
  cols: number;
  rows: number;
}

export interface TerminalHost {
  spawn(spec: SpawnSpec): TerminalSession;
  list(): readonly TerminalSession[];
  write(id: TerminalId, data: string): void;
  resize(id: TerminalId, cols: number, rows: number): void;
  kill(id: TerminalId): void;
  killAll(): void;
  onEvent(listener: (event: TerminalEvent) => void): () => void;
}

// ---------- Settings / platform ----------

export interface SettingsStore {
  get(): AppSettings;
  update(patch: SettingsPatch): AppSettings;
  setApiKey(key: string | null): AppSettings;
  /** Decrypted key for Claude calls; null when unset. Never sent to the renderer. */
  getApiKey(): string | null;
}

export interface Clock {
  now(): Date;
}
