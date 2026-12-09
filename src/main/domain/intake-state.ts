// Intake as a pure state machine: `reduce(state, event)` and `toSnapshot(state, now)`. IntakeService is the only
// caller; it does the I/O and feeds results back in as events.

import type {
  AppSettings,
  BumpDirection,
  FeedbackId,
  IntakeEntry,
  IntakeItem,
  IntakeSnapshot,
  IsoDate,
  ItemId,
  ItemVisibility,
  PriorityFeedback,
  RankedBy,
  SourceId,
  SourceStatus,
} from '@shared/domain';
import { bump, placeByScore, type Ranked } from './display-order';
import { assess } from './heuristic';
import type { RankingResult, StoredRefresh } from './ports';

export type RefreshKind = 'full' | 'free';
export type RefreshPhase = { state: 'idle' } | { state: 'running'; kind: RefreshKind; startedAt: IsoDate };
export type HiddenVisibility = Exclude<ItemVisibility, { state: 'active' }>;
export type AutoRefresh = AppSettings['autoRefresh'];

export type SourceOutcome =
  | { type: 'ok'; items: readonly IntakeItem[]; notice?: string | null }
  | { type: 'error'; message: string }
  | { type: 'needs-setup'; hint: string }
  /**
   * Known rows read again without a model call: fresh copies by id, null for a row that leaves. `before` is the chip
   * from before the pass: an error or a setup hint stays, since the pass read only rows, not the source.
   */
  | { type: 'refreshed'; items: ReadonlyMap<ItemId, IntakeItem | null>; before: SourceStatus }
  /** The pass failed: the chip goes back to the status it had before the refresh started. */
  | { type: 'kept'; status: SourceStatus };

export interface IntakeState {
  /** Every known item in display order, hidden ones included (they keep their slot). */
  readonly list: readonly Ranked[];
  /** Hidden items only; absent means active. May name items no source returns right now. */
  readonly visibility: ReadonlyMap<ItemId, HiddenVisibility>;
  readonly changedSincePark: ReadonlySet<ItemId>;
  /** Newest first. */
  readonly feedback: readonly PriorityFeedback[];
  readonly sources: Readonly<Record<SourceId, SourceStatus>>;
  readonly phase: RefreshPhase;
  readonly lastRefreshedAt: IsoDate | null;
  readonly rankedBy: RankedBy | null;
  readonly rankingNotice: string | null;
  readonly autoRefresh: AutoRefresh;
  /** Items the owner added (the prompt bar), and when. They stay until removed, whatever their source returns. */
  readonly added: ReadonlyMap<ItemId, IsoDate>;
  /** Added items no source returned at its last merge: removing one drops its row. Left out of the stored refresh. */
  readonly addedOnly: ReadonlySet<ItemId>;
}

type At = { at: IsoDate };

/** Every event carries its time; snoozes that ended by then expire before the event applies. */
export type IntakeEvent = At &
  (
    | { type: 'refresh-started'; kind: RefreshKind; sourceIds: readonly SourceId[] }
    | { type: 'source-finished'; sourceId: SourceId; outcome: SourceOutcome }
    /** Ends a full refresh with a fresh ranking of the active items. */
    | { type: 'ranking-applied'; result: RankingResult; notice: string | null }
    /** Ends a free refresh: no ranking call, new items already sit at their heuristic place. */
    | { type: 'refresh-finished' }
    | { type: 'bumped'; feedback: PriorityFeedback; toEdge: boolean }
    | { type: 'parked'; itemId: ItemId; reason: string | null; feedback: PriorityFeedback | null }
    | { type: 'snoozed'; itemId: ItemId; until: IsoDate }
    | { type: 'restored'; itemId: ItemId }
    | { type: 'snoozes-expired' }
    | { type: 'feedback-toggled'; id: FeedbackId; active: boolean }
    | { type: 'feedback-removed'; id: FeedbackId }
    | { type: 'settings-changed'; autoRefresh: AutoRefresh }
    /** The owner added these; an item already added keeps its first time and takes the new copy. */
    | { type: 'items-added'; items: readonly IntakeItem[] }
    /** The owner removed an added item: its row goes unless a source still returns it. */
    | { type: 'added-removed'; itemId: ItemId }
    /** One item read again on its own: its fresh copy, or null when it no longer needs the owner. */
    | { type: 'item-refreshed'; itemId: ItemId; item: IntakeItem | null }
  );

const IDLE_SOURCES: Readonly<Record<SourceId, SourceStatus>> = {
  jira: { state: 'idle' },
  slack: { state: 'idle' },
  github: { state: 'idle' },
  alerts: { state: 'idle' },
};

export interface LoadedIntake {
  refresh: StoredRefresh | null;
  displayOrder: readonly ItemId[] | null;
  visibility: ReadonlyMap<ItemId, ItemVisibility>;
  /** Newest first. */
  feedback: readonly PriorityFeedback[];
  autoRefresh: AutoRefresh;
  /** From the added-item store; absent means none. */
  added?: readonly { item: IntakeItem; addedAt: IsoDate }[];
}

export function initialState(loaded: LoadedIntake): IntakeState {
  const { refresh } = loaded;
  const byRank = (refresh?.items ?? [])
    .flatMap((item) => {
      const ranking = refresh?.rankings.get(item.id);
      return ranking ? [{ item, ranking }] : [];
    })
    .sort((a, b) => a.ranking.rank - b.ranking.rank);
  // The saved display order (bumps) wins; anything it does not name follows in rank order (sort is stable).
  const position = new Map(loaded.displayOrder?.map((id, index) => [id, index]));
  const last = Number.MAX_SAFE_INTEGER;
  byRank.sort((a, b) => (position.get(a.item.id) ?? last) - (position.get(b.item.id) ?? last));
  let list: readonly Ranked[] = byRank.map(({ item, ranking: { rank: _rank, ...assessment } }) => ({
    item,
    assessment,
  }));
  // The stored refresh leaves out items only the owner added; they come back at their heuristic place.
  const addedOnly = new Set<ItemId>();
  for (const { item, addedAt } of loaded.added ?? []) {
    if (list.some((row) => row.item.id === item.id)) continue;
    addedOnly.add(item.id);
    list = placeByScore(list, { item, assessment: assess(item, new Date(addedAt)) });
  }
  const visibility = new Map<ItemId, HiddenVisibility>();
  for (const [id, v] of loaded.visibility) if (v.state !== 'active') visibility.set(id, v);
  return {
    list,
    visibility,
    changedSincePark: new Set(),
    feedback: loaded.feedback,
    sources: refresh?.sources ?? IDLE_SOURCES,
    phase: { state: 'idle' },
    lastRefreshedAt: refresh?.finishedAt ?? null,
    rankedBy: refresh?.rankedBy ?? null,
    rankingNotice: refresh?.rankingNotice ?? null,
    autoRefresh: loaded.autoRefresh,
    added: new Map((loaded.added ?? []).map(({ item, addedAt }) => [item.id, addedAt])),
    addedOnly,
  };
}

const snoozeEnded = (v: HiddenVisibility, at: IsoDate): boolean => v.state === 'snoozed' && v.until <= at;

function visibilityAt(state: IntakeState, id: ItemId, at: IsoDate): ItemVisibility {
  const v = state.visibility.get(id);
  return v && !snoozeEnded(v, at) ? v : { state: 'active' };
}

function expireSnoozes(state: IntakeState, at: IsoDate): IntakeState {
  const ended = [...state.visibility].filter(([, v]) => snoozeEnded(v, at));
  if (ended.length === 0) return state;
  const visibility = new Map(state.visibility);
  for (const [id] of ended) visibility.delete(id);
  return { ...state, visibility };
}

const withoutKey = <K, V>(map: ReadonlyMap<K, V>, key: K): ReadonlyMap<K, V> => {
  if (!map.has(key)) return map;
  const next = new Map(map);
  next.delete(key);
  return next;
};

const withoutMember = <T>(set: ReadonlySet<T>, member: T): ReadonlySet<T> => {
  if (!set.has(member)) return set;
  const next = new Set(set);
  next.delete(member);
  return next;
};

const find = (state: IntakeState, id: ItemId): Ranked | undefined => state.list.find((row) => row.item.id === id);

/** The owner acted on the item, so the "changed" flag has done its job. */
const acted = (state: IntakeState, id: ItemId): IntakeState => {
  const changedSincePark = withoutMember(state.changedSincePark, id);
  return changedSincePark === state.changedSincePark ? state : { ...state, changedSincePark };
};

function hide(state: IntakeState, id: ItemId, visibility: HiddenVisibility): IntakeState {
  return { ...acted(state, id), visibility: new Map(state.visibility).set(id, visibility) };
}

/**
 * Replaces one source's rows with its fresh items. Known items keep their place and assessment (a free refresh
 * never re-ranks them); new items go where the heuristic puts them; parked items whose fingerprint moved come back.
 * An added item the source leaves out keeps its row.
 */
function mergeSourceItems(
  state: IntakeState,
  sourceId: SourceId,
  items: readonly IntakeItem[],
  at: IsoDate,
): IntakeState {
  const incoming = new Map(items.map((item) => [item.id, item]));
  let list: readonly Ranked[] = state.list.flatMap((row) => {
    if (row.item.sourceId !== sourceId) return [row];
    const item = incoming.get(row.item.id);
    if (item) return [{ item, assessment: row.assessment }];
    return state.added.has(row.item.id) ? [row] : [];
  });
  const known = new Set(list.map((row) => row.item.id));
  const now = new Date(at);
  for (const item of items) {
    if (!known.has(item.id)) list = placeByScore(list, { item, assessment: assess(item, now) });
  }

  let visibility = state.visibility;
  let changedSincePark = state.changedSincePark;
  for (const item of items) {
    const v = visibility.get(item.id);
    if (v?.state !== 'parked' || v.fingerprint === item.fingerprint) continue;
    visibility = withoutKey(visibility, item.id);
    changedSincePark = new Set(changedSincePark).add(item.id);
  }

  let addedOnly = state.addedOnly;
  for (const row of list) {
    const id = row.item.id;
    if (row.item.sourceId !== sourceId || !state.added.has(id)) continue;
    const only = !incoming.has(id);
    if (only !== addedOnly.has(id)) addedOnly = only ? new Set(addedOnly).add(id) : withoutMember(addedOnly, id);
  }
  return { ...state, list, visibility, changedSincePark, addedOnly };
}

/**
 * One row read again: it takes the fresh copy and keeps its place, and a parked one whose fingerprint moved comes back,
 * as on a source merge. Null drops the row, unless the owner added it. A row that left meanwhile stays gone.
 */
function refreshItem(state: IntakeState, id: ItemId, item: IntakeItem | null): IntakeState {
  if (!find(state, id)) return state;
  if (item === null) {
    if (!state.added.has(id)) return { ...state, list: state.list.filter((row) => row.item.id !== id) };
    return state.addedOnly.has(id) ? state : { ...state, addedOnly: new Set(state.addedOnly).add(id) };
  }
  const list = state.list.map((row) => (row.item.id === id ? { ...row, item } : row));
  const v = state.visibility.get(id);
  if (v?.state !== 'parked' || v.fingerprint === item.fingerprint) return { ...state, list };
  return {
    ...state,
    list,
    visibility: withoutKey(state.visibility, id),
    changedSincePark: new Set(state.changedSincePark).add(id),
  };
}

function addItems(state: IntakeState, items: readonly IntakeItem[], at: IsoDate): IntakeState {
  let list = state.list;
  const added = new Map(state.added);
  const addedOnly = new Set(state.addedOnly);
  const now = new Date(at);
  for (const item of items) {
    const known = list.some((row) => row.item.id === item.id);
    if (known) list = list.map((row) => (row.item.id === item.id ? { ...row, item } : row));
    else {
      list = placeByScore(list, { item, assessment: assess(item, now) });
      addedOnly.add(item.id);
    }
    if (!added.has(item.id)) added.set(item.id, at);
  }
  return { ...state, list, added, addedOnly };
}

function removeAdded(state: IntakeState, id: ItemId): IntakeState {
  if (!state.added.has(id)) return state;
  const list = state.addedOnly.has(id) ? state.list.filter((row) => row.item.id !== id) : state.list;
  return { ...state, list, added: withoutKey(state.added, id), addedOnly: withoutMember(state.addedOnly, id) };
}

function applyRanking(state: IntakeState, result: RankingResult): readonly Ranked[] {
  const ranked = state.list
    .filter((row) => result.rankings.has(row.item.id))
    .map((row) => ({ row, ranking: result.rankings.get(row.item.id)! }))
    .sort((a, b) => a.ranking.rank - b.ranking.rank)
    .map(({ row, ranking: { rank: _rank, ...assessment } }) => ({ item: row.item, assessment }));
  // Hidden items were left out of the ranking input; slot them back in by their last score.
  return state.list.filter((row) => !result.rankings.has(row.item.id)).reduce<readonly Ranked[]>(placeByScore, ranked);
}

function apply(state: IntakeState, event: IntakeEvent): IntakeState {
  switch (event.type) {
    case 'refresh-started': {
      const running: SourceStatus = { state: 'running', startedAt: event.at };
      const sources = { ...state.sources };
      for (const id of event.sourceIds) sources[id] = running;
      return { ...state, sources, phase: { state: 'running', kind: event.kind, startedAt: event.at } };
    }
    case 'source-finished': {
      const { outcome, sourceId, at } = event;
      if (outcome.type === 'kept') return { ...state, sources: { ...state.sources, [sourceId]: outcome.status } };
      if (outcome.type === 'refreshed') {
        let merged = state;
        for (const [id, item] of outcome.items) merged = refreshItem(merged, id, item);
        const { before } = outcome;
        const count = merged.list.filter((row) => row.item.sourceId === sourceId).length;
        const status: SourceStatus =
          before.state === 'error' || before.state === 'needs-setup' ? before : { state: 'ok', finishedAt: at, count };
        return { ...merged, sources: { ...state.sources, [sourceId]: status } };
      }
      const status: SourceStatus =
        outcome.type === 'ok'
          ? {
              state: 'ok',
              finishedAt: at,
              count: outcome.items.length,
              ...(outcome.notice ? { notice: outcome.notice } : {}),
            }
          : outcome.type === 'error'
            ? { state: 'error', finishedAt: at, message: outcome.message }
            : { state: 'needs-setup', hint: outcome.hint };
      const merged = outcome.type === 'ok' ? mergeSourceItems(state, sourceId, outcome.items, at) : state;
      return { ...merged, sources: { ...state.sources, [sourceId]: status } };
    }
    case 'ranking-applied':
      return {
        ...state,
        list: applyRanking(state, event.result),
        phase: { state: 'idle' },
        lastRefreshedAt: event.at,
        rankedBy: event.result.rankedBy,
        rankingNotice: event.notice,
      };
    case 'refresh-finished':
      return { ...state, phase: { state: 'idle' }, lastRefreshedAt: event.at, rankedBy: state.rankedBy ?? 'heuristic' };
    case 'bumped': {
      const { itemId, direction } = event.feedback;
      if (!find(state, itemId)) return state;
      const isActive = (id: ItemId) => !state.visibility.has(id);
      const list = bump(state.list, itemId, direction, event.toEdge, isActive);
      return { ...acted(state, itemId), list, feedback: [event.feedback, ...state.feedback] };
    }
    case 'parked': {
      const row = find(state, event.itemId);
      if (!row) return state;
      const parked = hide(state, event.itemId, {
        state: 'parked',
        at: event.at,
        reason: event.reason,
        fingerprint: row.item.fingerprint,
      });
      return event.feedback ? { ...parked, feedback: [event.feedback, ...state.feedback] } : parked;
    }
    case 'snoozed':
      if (!find(state, event.itemId)) return state;
      return hide(state, event.itemId, { state: 'snoozed', at: event.at, until: event.until });
    case 'restored': {
      const restored = acted(state, event.itemId);
      const visibility = withoutKey(state.visibility, event.itemId);
      return visibility === state.visibility ? restored : { ...restored, visibility };
    }
    case 'snoozes-expired':
      return state;
    case 'feedback-toggled':
      return {
        ...state,
        feedback: state.feedback.map((f) => (f.id === event.id ? { ...f, active: event.active } : f)),
      };
    case 'feedback-removed':
      return { ...state, feedback: state.feedback.filter((f) => f.id !== event.id) };
    case 'items-added':
      return event.items.length === 0 ? state : addItems(state, event.items, event.at);
    case 'added-removed':
      return removeAdded(state, event.itemId);
    case 'item-refreshed':
      return refreshItem(state, event.itemId, event.item);
    case 'settings-changed': {
      const { free, claude } = event.autoRefresh;
      if (free === state.autoRefresh.free && claude === state.autoRefresh.claude) return state;
      return { ...state, autoRefresh: event.autoRefresh };
    }
  }
}

export function reduce(state: IntakeState, event: IntakeEvent): IntakeState {
  return apply(expireSnoozes(state, event.at), event);
}

/** The items the prioritizer sees: everything not hidden, in display order. */
export function rankingInput(state: IntakeState, now: IsoDate): IntakeItem[] {
  return state.list.filter((row) => visibilityAt(state, row.item.id, now).state === 'active').map((row) => row.item);
}

export function toSnapshot(state: IntakeState, now: IsoDate): IntakeSnapshot {
  const feedbackByItem = new Map<ItemId, PriorityFeedback[]>();
  for (const f of state.feedback) {
    if (f.active) feedbackByItem.set(f.itemId, [...(feedbackByItem.get(f.itemId) ?? []), f]);
  }
  const rows = state.list.map((row) => ({ row, visibility: visibilityAt(state, row.item.id, now) }));
  const ordered = [
    ...rows.filter((r) => r.visibility.state === 'active'),
    ...rows.filter((r) => r.visibility.state !== 'active'),
  ];
  const entries = ordered.map(({ row, visibility }, index): IntakeEntry => ({
    item: row.item,
    ranking: { rank: index + 1, ...row.assessment },
    visibility,
    feedback: feedbackByItem.get(row.item.id) ?? [],
    changedSincePark: state.changedSincePark.has(row.item.id),
    addedAt: state.added.get(row.item.id) ?? null,
  }));
  return {
    entries,
    sources: state.sources,
    refreshing: state.phase.state === 'running',
    lastRefreshedAt: state.lastRefreshedAt,
    rankedBy: state.rankedBy,
    rankingNotice: state.rankingNotice,
  };
}

/**
 * What the repository stores at the end of a refresh: ranks are display positions. Items only the owner added live
 * in the added-item store instead.
 */
export function toStoredRefresh(state: IntakeState, finishedAt: IsoDate): StoredRefresh {
  const list = state.list.filter((row) => !state.addedOnly.has(row.item.id));
  return {
    finishedAt,
    rankedBy: state.rankedBy ?? 'heuristic',
    rankingNotice: state.rankingNotice,
    items: list.map((row) => row.item),
    rankings: new Map(list.map((row, index) => [row.item.id, { rank: index + 1, ...row.assessment }])),
    sources: state.sources,
  };
}

export const displayOrder = (state: IntakeState): ItemId[] => state.list.map((row) => row.item.id);

export function bumpFeedback(
  item: IntakeItem,
  direction: BumpDirection,
  reason: string,
  id: FeedbackId,
  at: IsoDate,
): PriorityFeedback {
  return {
    id,
    itemId: item.id,
    itemSnapshot: { kind: item.kind, title: item.title, metadata: item.metadata },
    direction,
    reason,
    createdAt: at,
    active: true,
  };
}
