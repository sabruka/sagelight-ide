// The imperative shell around the Intake reducer: runs sources and ranking, persists what changed, publishes
// snapshots, and runs the snooze and auto-refresh timers. All Intake logic lives in intake-state.ts.

import { randomUUID } from 'node:crypto';
import type {
  BumpDirection,
  FeedbackId,
  IntakeItem,
  IntakeSnapshot,
  IsoDate,
  ItemId,
  PriorityFeedback,
  SourceId,
  SourceStatus,
} from '@shared/domain';
import {
  bumpFeedback,
  displayOrder,
  initialState,
  rankingInput,
  reduce,
  toSnapshot,
  toStoredRefresh,
  type AutoRefresh,
  type IntakeEvent,
  type IntakeState,
  type RefreshKind,
  type SourceOutcome,
} from './intake-state';
import { toIsoDate } from './metadata';
import {
  SourceNeedsSetupError,
  type AddedItemStore,
  type Clock,
  type FeedbackStore,
  type IntakeRepository,
  type ItemLookup,
  type ItemSource,
  type ItemStateStore,
  type KnownItemRefresher,
  type Prioritizer,
  type RankingResult,
} from './ports';

export interface RegisteredSource {
  source: ItemSource;
  /** `free` sources make no model calls and run on the frequent auto-refresh; `claude` ones only on a full refresh. */
  cost: 'free' | 'claude';
}

/**
 * Claude work that rides along with a full refresh but returns no items, such as reading the review channel. Runs
 * beside the sources, under the same timeout; a failure is logged and fails nothing else.
 */
export interface ClaudeJob {
  name: string;
  run(signal: AbortSignal): Promise<void>;
}

export interface Timers {
  /** Runs `run` every `ms` until the returned function is called. */
  every(ms: number, run: () => void): () => void;
}

export interface IntakeServiceDeps {
  sources: readonly RegisteredSource[];
  claudeJobs?: readonly ClaudeJob[];
  /** Re-read a source's known rows on a free refresh, beside the sources. */
  knownRefreshers?: readonly KnownItemRefresher[];
  prioritizer: Prioritizer;
  /** Used when `prioritizer` fails or times out. */
  fallback: Prioritizer;
  repository: IntakeRepository;
  feedbackStore: FeedbackStore;
  itemStateStore: ItemStateStore;
  addedItemStore: AddedItemStore;
  clock: Clock;
  publish: (snapshot: IntakeSnapshot) => void;
  autoRefresh: AutoRefresh;
  newId?: () => string;
  timers?: Timers;
  sourceTimeoutMs?: number;
  rankingTimeoutMs?: number;
}

export class UnknownItemError extends Error {
  override readonly name = 'UnknownItemError';
}

const MINUTE_MS = 60_000;

export const intervalTimers: Timers = {
  every(ms, run) {
    const handle = setInterval(run, ms);
    return () => clearInterval(handle);
  },
};

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class IntakeService implements ItemLookup {
  private state: IntakeState;
  private running: { kind: RefreshKind; sourceIds: readonly SourceId[]; done: Promise<void> } | null = null;
  private queuedFull: Promise<void> | null = null;
  private readonly lifetime = new AbortController();
  private cancelAutoRefresh: Array<() => void> = [];
  private cancelSnoozeTick: () => void = () => {};

  constructor(private readonly deps: IntakeServiceDeps) {
    this.state = initialState({
      refresh: deps.repository.loadLatestRefresh(),
      displayOrder: deps.repository.loadDisplayOrder(),
      visibility: deps.itemStateStore.all(),
      feedback: deps.feedbackStore.list(),
      autoRefresh: deps.autoRefresh,
      added: deps.addedItemStore.all(),
    });
  }

  /** Starts the timers and, when free auto-refresh is on, a free refresh so GitHub is current at launch. */
  start(): void {
    this.cancelSnoozeTick = this.timers.every(MINUTE_MS, () =>
      this.dispatch({ type: 'snoozes-expired', at: this.now() }),
    );
    this.scheduleAutoRefresh();
    if (this.state.autoRefresh.free !== null) this.refreshInBackground('free');
  }

  dispose(): void {
    this.lifetime.abort(new Error('Sagelight is quitting'));
    this.cancelSnoozeTick();
    for (const cancel of this.cancelAutoRefresh) cancel();
  }

  snapshot(): IntakeSnapshot {
    return toSnapshot(this.state, this.now());
  }

  get(itemId: ItemId): IntakeItem | null {
    return this.state.list.find((row) => row.item.id === itemId)?.item ?? null;
  }

  /** Newest first. */
  feedback(): readonly PriorityFeedback[] {
    return this.state.feedback;
  }

  /**
   * Resolves when the refresh finishes. Joins a refresh already running; a full refresh asked for during a free
   * one runs right after it.
   */
  refresh(kind: RefreshKind = 'full'): Promise<void> {
    const running = this.running;
    if (running) {
      if (kind === 'free' || running.kind === 'full') return running.done;
      this.queuedFull ??= running.done
        .catch(() => undefined)
        .then(() => {
          this.queuedFull = null;
          return this.refresh('full');
        });
      return this.queuedFull;
    }
    return this.launch(
      kind,
      this.deps.sources.filter((s) => kind === 'full' || s.cost === 'free'),
      kind === 'free',
    );
  }

  /**
   * Fetches one source on its own and merges its items without ranking: new ones go where the heuristic puts them, as
   * on a free refresh. Joins a refresh already fetching that source, and runs right after one that is not.
   */
  refreshSource(sourceId: SourceId): Promise<void> {
    const registered = this.deps.sources.find((s) => s.source.id === sourceId);
    if (!registered) return Promise.reject(new Error(`No ${sourceId} source`));
    const running = this.running;
    if (running?.sourceIds.includes(sourceId)) return running.done;
    if (running) return running.done.catch(() => undefined).then(() => this.refreshSource(sourceId));
    return this.launch('free', [registered], false);
  }

  /**
   * Reads one item again through its source and merges it alone, without ranking; an item that no longer needs the
   * owner leaves, unless they added it. Rejects with the source's error, and leaves the row as it was.
   */
  async refreshItem(itemId: ItemId): Promise<void> {
    const item = this.require(itemId);
    const registered = this.deps.sources.find((s) => s.source.id === item.sourceId);
    if (!registered) throw new Error(`No ${item.sourceId} source`);
    const fresh = await this.withTimeout(
      (signal) => registered.source.fetchOne(item, signal),
      this.deps.sourceTimeoutMs ?? 90_000,
    );
    if (fresh !== null && fresh.id !== item.id) throw new Error(`${item.sourceId} answered with ${fresh.id}`);
    if (fresh !== null && this.state.added.has(itemId)) this.deps.addedItemStore.add([fresh], this.now());
    this.dispatch({ type: 'item-refreshed', itemId, item: fresh, at: this.now() });
    // A refresh running now saves when it ends; otherwise the fresh copy is saved here, so it outlives a restart.
    const { phase, lastRefreshedAt } = this.state;
    if (phase.state === 'idle' && lastRefreshedAt !== null) {
      this.deps.repository.saveRefresh(toStoredRefresh(this.state, lastRefreshedAt));
    }
  }

  private launch(kind: RefreshKind, sources: readonly RegisteredSource[], withRefreshers: boolean): Promise<void> {
    const done = this.runRefresh(
      kind,
      sources.map((s) => s.source),
      withRefreshers,
    ).finally(() => {
      this.running = null;
    });
    this.running = { kind, sourceIds: sources.map((s) => s.source.id), done };
    return done;
  }

  bump(input: { itemId: ItemId; direction: BumpDirection; reason: string; toEdge: boolean }): void {
    const item = this.require(input.itemId);
    const at = this.now();
    const feedback = bumpFeedback(item, input.direction, input.reason, this.newId(), at);
    this.dispatch({ type: 'bumped', feedback, toEdge: input.toEdge, at });
  }

  /** A park with a reason also records `down` feedback, so the prioritizer learns from it. */
  park(itemId: ItemId, reason: string | null): void {
    const item = this.require(itemId);
    const at = this.now();
    const feedback = reason ? bumpFeedback(item, 'down', reason, this.newId(), at) : null;
    this.dispatch({ type: 'parked', itemId, reason, feedback, at });
  }

  snooze(itemId: ItemId, until: IsoDate): void {
    this.require(itemId);
    this.dispatch({ type: 'snoozed', itemId, until, at: this.now() });
  }

  restore(itemId: ItemId): void {
    this.dispatch({ type: 'restored', itemId, at: this.now() });
  }

  setFeedbackActive(id: FeedbackId, active: boolean): void {
    this.dispatch({ type: 'feedback-toggled', id, active, at: this.now() });
  }

  removeFeedback(id: FeedbackId): void {
    this.dispatch({ type: 'feedback-removed', id, at: this.now() });
  }

  /** Adds items to Intake until the owner removes them. Returns how many were not added already. */
  addItems(items: readonly IntakeItem[]): number {
    if (items.length === 0) return 0;
    const at = this.now();
    const fresh = new Set(items.map((item) => item.id).filter((id) => !this.state.added.has(id))).size;
    this.deps.addedItemStore.add(items, at);
    this.dispatch({ type: 'items-added', items, at });
    return fresh;
  }

  /** Forgets an added item: its row goes unless a source still returns it. */
  removeAdded(itemId: ItemId): void {
    this.deps.addedItemStore.remove(itemId);
    this.dispatch({ type: 'added-removed', itemId, at: this.now() });
  }

  settingsChanged(autoRefresh: AutoRefresh): void {
    this.dispatch({ type: 'settings-changed', autoRefresh, at: this.now() });
  }

  private async runRefresh(kind: RefreshKind, sources: readonly ItemSource[], withRefreshers: boolean): Promise<void> {
    const fetched = new Set(sources.map((s) => s.id));
    // A source with no rows has nothing to re-read: its chip keeps what it had, not "0 items, just now".
    const hasRows = (sourceId: SourceId) => this.state.list.some((row) => row.item.sourceId === sourceId);
    const refreshers = withRefreshers
      ? (this.deps.knownRefreshers ?? []).filter(
          (r) => !fetched.has(r.sourceId) && r.available() && hasRows(r.sourceId),
        )
      : [];
    const before = new Map(refreshers.map((r) => [r.sourceId, this.state.sources[r.sourceId]]));
    const sourceIds = [...sources.map((s) => s.id), ...refreshers.map((r) => r.sourceId)];
    this.dispatch({ type: 'refresh-started', kind, sourceIds, at: this.now() });
    const jobs = kind === 'full' ? (this.deps.claudeJobs ?? []) : [];
    await Promise.all([
      ...sources.map(async (source) => {
        const outcome = await this.fetchFrom(source);
        this.dispatch({ type: 'source-finished', sourceId: source.id, outcome, at: this.now() });
      }),
      ...refreshers.map(async (refresher) => {
        const outcome = await this.refreshKnown(refresher, before.get(refresher.sourceId)!);
        this.dispatch({ type: 'source-finished', sourceId: refresher.sourceId, outcome, at: this.now() });
      }),
      ...jobs.map((job) => this.runJob(job)),
    ]);
    if (this.lifetime.signal.aborted) return;
    if (kind === 'free') return this.dispatch({ type: 'refresh-finished', at: this.now() });
    const { result, notice } = await this.rank();
    this.dispatch({ type: 'ranking-applied', result, notice, at: this.now() });
  }

  private async runJob(job: ClaudeJob): Promise<void> {
    try {
      await this.withTimeout((signal) => job.run(signal), this.deps.sourceTimeoutMs ?? 90_000);
    } catch (error) {
      console.error(`[intake] ${job.name} failed: ${messageOf(error)}`);
    }
  }

  /** The failure is the refresher's to log; the chip keeps the status it had before the pass. */
  private async refreshKnown(refresher: KnownItemRefresher, before: SourceStatus): Promise<SourceOutcome> {
    const rows = this.state.list.filter((row) => row.item.sourceId === refresher.sourceId).map((row) => row.item);
    try {
      const items = await this.withTimeout(
        (signal) => refresher.refresh(rows, signal),
        this.deps.sourceTimeoutMs ?? 90_000,
      );
      const addedCopies = [...items].flatMap(([id, item]) => (item !== null && this.state.added.has(id) ? [item] : []));
      if (addedCopies.length > 0) this.deps.addedItemStore.add(addedCopies, this.now());
      return { type: 'refreshed', items, before };
    } catch {
      return { type: 'kept', status: before };
    }
  }

  private async fetchFrom(source: ItemSource): Promise<SourceOutcome> {
    const timeoutMs = this.deps.sourceTimeoutMs ?? 90_000;
    try {
      const items = await this.withTimeout((signal) => source.fetch(signal), timeoutMs);
      return { type: 'ok', items, notice: source.notice?.() ?? null };
    } catch (error) {
      if (error instanceof SourceNeedsSetupError) return { type: 'needs-setup', hint: error.hint };
      return { type: 'error', message: messageOf(error) };
    }
  }

  private async rank(): Promise<{ result: RankingResult; notice: string | null }> {
    const items = rankingInput(this.state, this.now());
    const { feedback } = this.state;
    const timeoutMs = this.deps.rankingTimeoutMs ?? 180_000;
    try {
      const result = await this.withTimeout((signal) => this.deps.prioritizer.rank(items, feedback, signal), timeoutMs);
      return { result, notice: null };
    } catch (error) {
      const result = await this.deps.fallback.rank(items, feedback, this.lifetime.signal);
      return { result, notice: `Claude ranking failed, so this is the heuristic order. ${messageOf(error)}` };
    }
  }

  /**
   * Runs `run` with a signal that aborts on timeout or quit, and stops waiting at that moment even if `run`
   * ignores the signal, so a stuck call never hangs a refresh.
   */
  private async withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T> {
    const controller = new AbortController();
    const stop = () => controller.abort(this.lifetime.signal.reason);
    this.lifetime.signal.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(() => controller.abort(new Error(`Timed out after ${timeoutMs / 1000} s`)), timeoutMs);
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
    });
    try {
      return await Promise.race([run(controller.signal), aborted]);
    } finally {
      clearTimeout(timer);
      this.lifetime.signal.removeEventListener('abort', stop);
    }
  }

  private dispatch(event: IntakeEvent): void {
    if (this.lifetime.signal.aborted) return;
    const prev = this.state;
    const next = reduce(prev, event);
    if (next === prev) return;
    this.state = next;
    this.persist(prev, next, event.at);
    this.deps.publish(toSnapshot(next, event.at));
    if (next.autoRefresh !== prev.autoRefresh) this.scheduleAutoRefresh();
  }

  /** Writes only what changed between two states, so derived changes (a park returning, a snooze ending) persist too. */
  private persist(prev: IntakeState, next: IntakeState, at: IsoDate): void {
    const { repository, itemStateStore, feedbackStore } = this.deps;
    if (prev.phase.state === 'running' && next.phase.state === 'idle') {
      repository.saveRefresh(toStoredRefresh(next, next.lastRefreshedAt ?? at));
    } else if (next.list !== prev.list && next.phase.state === 'idle' && next.lastRefreshedAt !== null) {
      repository.saveDisplayOrder(displayOrder(next));
    }

    if (next.visibility !== prev.visibility) {
      for (const [id, visibility] of next.visibility) {
        if (prev.visibility.get(id) !== visibility) itemStateStore.set(id, visibility);
      }
      for (const id of prev.visibility.keys()) if (!next.visibility.has(id)) itemStateStore.clear(id);
    }

    if (next.feedback !== prev.feedback) {
      const before = new Map(prev.feedback.map((f) => [f.id, f]));
      const after = new Set(next.feedback.map((f) => f.id));
      for (const f of next.feedback) {
        const old = before.get(f.id);
        if (!old) feedbackStore.add(f);
        else if (old.active !== f.active) feedbackStore.setActive(f.id, f.active);
      }
      for (const id of before.keys()) if (!after.has(id)) feedbackStore.remove(id);
    }
  }

  private scheduleAutoRefresh(): void {
    for (const cancel of this.cancelAutoRefresh) cancel();
    const { free, claude } = this.state.autoRefresh;
    this.cancelAutoRefresh = [
      ...(free === null ? [] : [this.timers.every(free * MINUTE_MS, () => this.refreshInBackground('free'))]),
      ...(claude === null ? [] : [this.timers.every(claude * MINUTE_MS, () => this.refreshInBackground('full'))]),
    ];
  }

  private refreshInBackground(kind: RefreshKind): void {
    this.refresh(kind).catch((error: unknown) => console.error(`[intake] ${kind} refresh failed`, error));
  }

  private require(itemId: ItemId): IntakeItem {
    const item = this.get(itemId);
    if (!item) throw new UnknownItemError(`No Intake item ${itemId}`);
    return item;
  }

  private get timers(): Timers {
    return this.deps.timers ?? intervalTimers;
  }

  private now(): IsoDate {
    return toIsoDate(this.deps.clock.now());
  }

  private newId(): FeedbackId {
    return (this.deps.newId ?? randomUUID)() as FeedbackId;
  }
}
