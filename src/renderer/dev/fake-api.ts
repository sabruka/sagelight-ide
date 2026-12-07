// A complete in-memory SagelightApi, so the renderer runs in a plain browser with invented data.
// How to run it: README.md in this folder. Nothing here opens a browser, a folder or a terminal.

import type {
  BumpDirection,
  FeedbackId,
  IntakeItem,
  IntakeSnapshot,
  IsoDate,
  ItemId,
  ItemVisibility,
  PriorityFeedback,
  Ranking,
  SourceId,
  TerminalEvent,
  TerminalId,
  TerminalProfile,
  TerminalSession,
  TerminalWindowState,
} from '@shared/domain';
import type { SagelightApi, Unsubscribe } from '@shared/ipc';
import { mergeAvailability, offersClose } from '../features/intake/merge';
import { refreshedEntries, seed, seedPrerequisites, seedSettings, type FakeScenario, type SeedEntry } from './seed';

const LATENCY_MS = 120;
/** How long each source "takes" during a refresh, so the running state is visible. */
const SOURCE_DELAY_MS: Record<SourceId, number> = { github: 700, jira: 1200, slack: 1700, alerts: 1400 };
const HOME = '/Users/you';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const iso = (date: Date): IsoDate => date.toISOString() as IsoDate;

/** Resolves like IPC: later, and with a copy, so callers can never mutate fake state. */
async function reply<T>(value: T): Promise<T> {
  await wait(LATENCY_MS);
  return structuredClone(value);
}

function emitter<T>() {
  const listeners = new Set<(value: T) => void>();
  return {
    on(listener: (value: T) => void): Unsubscribe {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit(value: T): void {
      for (const listener of listeners) listener(structuredClone(value));
    },
  };
}

interface Row {
  item: IntakeItem;
  ranking: Omit<Ranking, 'rank'>;
  visibility: ItemVisibility;
  changedSincePark: boolean;
}

const toRow = (entry: SeedEntry): Row => ({
  item: entry.item,
  ranking: { score: entry.score, horizon: entry.horizon, rationale: entry.rationale },
  visibility: entry.visibility,
  changedSincePark: entry.changedSincePark,
});

function profileTitle(profile: TerminalProfile): string {
  switch (profile.kind) {
    case 'shell':
      return 'zsh';
    case 'claude':
      return profile.agent ? `claude: ${profile.agent}` : 'claude';
    case 'custom':
      return profile.label;
  }
}

export function createFakeApi(scenario: FakeScenario, clock: () => Date = () => new Date()): SagelightApi {
  const initial = seed(clock(), scenario);
  let rows = new Map(initial.entries.map((entry) => [entry.item.id, toRow(entry)]));
  /** Ranked order, bumps applied. Hidden items keep their slot so Restore puts them back. */
  let order: ItemId[] = initial.entries.map((entry) => entry.item.id);
  let feedback: PriorityFeedback[] = initial.feedback;
  let status: Omit<IntakeSnapshot, 'entries'> = {
    sources: initial.sources,
    refreshing: false,
    lastRefreshedAt: initial.lastRefreshedAt,
    rankedBy: initial.rankedBy,
    rankingNotice: initial.rankingNotice,
  };
  let refreshing: Promise<void> | null = null;
  /** Merged and closed PRs stay gone after a refresh, as they do on GitHub. */
  const gone = new Set<ItemId>();
  let settings = seedSettings(scenario);
  const sessions = new Map<TerminalId, TerminalSession>();
  let sequence = 0;

  const snapshots = emitter<IntakeSnapshot>();
  const terminalEvents = emitter<TerminalEvent>();
  const terminalWindow = emitter<TerminalWindowState>();
  /** This page is the only window, so the fake terminal window is only a flag. */
  let terminalWindowVisible = false;
  const windowState = (): TerminalWindowState => ({ visible: terminalWindowVisible, sessions: sessions.size });
  const showTerminalWindow = () => {
    console.info('[fake api] would show the terminal window');
    terminalWindowVisible = true;
    terminalWindow.emit(windowState());
  };

  const row = (id: ItemId): Row => {
    const found = rows.get(id);
    if (!found) throw new Error(`no Intake item ${id}`);
    return found;
  };
  const isActive = (id: ItemId) => row(id).visibility.state === 'active';
  const update = (id: ItemId, patch: Partial<Row>) => rows.set(id, { ...row(id), ...patch });

  function snapshot(): IntakeSnapshot {
    const ordered = [...order.filter(isActive), ...order.filter((id) => !isActive(id))];
    return {
      ...status,
      entries: ordered.map((id, index) => {
        const { item, ranking, visibility, changedSincePark } = row(id);
        const active = feedback.filter((entry) => entry.itemId === id && entry.active);
        return { item, ranking: { ...ranking, rank: index + 1 }, visibility, feedback: active, changedSincePark };
      }),
    };
  }
  const publish = () => snapshots.emit(snapshot());

  /** A mutation that lands after an IPC-like delay; a bad id rejects the promise. */
  async function act(change: () => void): Promise<void> {
    await wait(LATENCY_MS);
    change();
  }

  function addFeedback(id: ItemId, direction: BumpDirection, reason: string) {
    const { kind, title, metadata } = row(id).item;
    const entry: PriorityFeedback = {
      id: `fake-fb-${++sequence}` as FeedbackId,
      itemId: id,
      itemSnapshot: { kind, title, metadata },
      direction,
      reason,
      createdAt: iso(clock()),
      active: true,
    };
    feedback = [entry, ...feedback];
  }

  /** A merged or closed PR leaves Intake for good. */
  function removePr(id: ItemId) {
    gone.add(id);
    rows.delete(id);
    order = order.filter((slot) => slot !== id);
    publish();
  }

  /** Moves an active item among the active items; hidden items stay in their slots. */
  function move(id: ItemId, direction: BumpDirection, toEdge: boolean) {
    const active = order.filter(isActive);
    const from = active.indexOf(id);
    if (from === -1) throw new Error(`${id} is hidden`);
    const edge = direction === 'up' ? 0 : active.length - 1;
    const to = toEdge ? edge : Math.min(Math.max(from + (direction === 'up' ? -1 : 1), 0), active.length - 1);
    active.splice(from, 1);
    active.splice(to, 0, id);
    order = order.map((slot) => (isActive(slot) ? (active.shift() ?? slot) : slot));
  }

  async function runRefresh(): Promise<void> {
    const startedAt = iso(clock());
    const due = (Object.keys(status.sources) as SourceId[]).filter((id) => status.sources[id].state !== 'needs-setup');
    const running = Object.fromEntries(due.map((id) => [id, { state: 'running' as const, startedAt }]));
    status = { ...status, refreshing: true, sources: { ...status.sources, ...running } };
    publish();

    const fresh = refreshedEntries(clock(), status.sources).filter((entry) => !gone.has(entry.item.id));
    await Promise.all(
      due.map(async (id) => {
        await wait(SOURCE_DELAY_MS[id]);
        const count = fresh.filter((entry) => entry.item.sourceId === id).length;
        status = { ...status, sources: { ...status.sources, [id]: { state: 'ok', finishedAt: iso(clock()), count } } };
        publish();
      }),
    );

    // A refresh re-ranks: bumps become guidance, not pins, so the seed order comes back.
    const now = clock();
    const kept = (entry: SeedEntry): Row => {
      const previous = rows.get(entry.item.id);
      const visibility = previous?.visibility ?? entry.visibility;
      const expired = visibility.state === 'snoozed' && new Date(visibility.until) <= now;
      return {
        ...toRow(entry),
        visibility: expired ? { state: 'active' } : visibility,
        changedSincePark: previous?.changedSincePark ?? entry.changedSincePark,
      };
    };
    rows = new Map(fresh.map((entry) => [entry.item.id, kept(entry)]));
    order = fresh.map((entry) => entry.item.id);
    status = {
      ...status,
      refreshing: false,
      lastRefreshedAt: iso(now),
      rankedBy: scenario === 'heuristic' ? 'heuristic' : 'claude',
    };
    publish();
  }

  function cwdFor(item: IntakeItem): string {
    const mapped = item.workspaceKey ? settings.workspaceMap[item.workspaceKey] : undefined;
    const repo = item.workspaceKey?.split('/')[1];
    return mapped ?? (settings.projectsDir && repo ? `${settings.projectsDir}/${repo}` : HOME);
  }

  function startSession(
    profile: TerminalProfile,
    cwd: string,
    extra: Partial<Pick<TerminalSession, 'title' | 'itemId' | 'handoff'>> = {},
  ): TerminalSession {
    const session: TerminalSession = {
      id: `fake-term-${++sequence}` as TerminalId,
      title: extra.title ?? profileTitle(profile),
      profile,
      cwd,
      status: { state: 'working' },
      startedAt: iso(clock()),
      itemId: extra.itemId ?? null,
      handoff: extra.handoff ?? null,
      claudeSessionId: null,
    };
    sessions.set(session.id, session);
    terminalEvents.emit({ type: 'created', session });
    terminalWindow.emit(windowState());
    const command = profile.kind === 'claude' && profile.prompt ? `$ claude "${profile.prompt}"\r\n` : '';
    terminalEvents.emit({ type: 'data', id: session.id, data: `${command}(fake terminal: nothing runs here)\r\n$ ` });
    return session;
  }

  return {
    intake: {
      getSnapshot: () => reply(snapshot()),
      refresh: () => {
        refreshing ??= runRefresh().finally(() => {
          refreshing = null;
        });
        return refreshing;
      },
      onSnapshot: snapshots.on,
      openExternal: (id) => act(() => console.info('[fake api] would open', row(id).item.url)),
    },
    feedback: {
      bump: ({ itemId, direction, reason, toEdge }) =>
        act(() => {
          move(itemId, direction, toEdge);
          addFeedback(itemId, direction, reason);
          update(itemId, { changedSincePark: false });
          publish();
        }),
    },
    itemState: {
      park: (itemId, reason) =>
        act(() => {
          const { fingerprint } = row(itemId).item;
          if (reason) addFeedback(itemId, 'down', reason);
          update(itemId, {
            visibility: { state: 'parked', at: iso(clock()), reason, fingerprint },
            changedSincePark: false,
          });
          publish();
        }),
      snooze: (itemId, until) =>
        act(() => {
          update(itemId, { visibility: { state: 'snoozed', at: iso(clock()), until }, changedSincePark: false });
          publish();
        }),
      restore: (itemId) =>
        act(() => {
          update(itemId, { visibility: { state: 'active' }, changedSincePark: false });
          publish();
        }),
    },
    pullRequests: {
      merge: ({ itemId, method }) =>
        act(() => {
          const availability = mergeAvailability(row(itemId).item);
          if ('blocked' in availability) throw new Error(`GitHub refused the merge: ${availability.blocked}`);
          if (!availability.methods.includes(method)) throw new Error(`This repo does not allow --${method}.`);
          removePr(itemId);
        }),
      close: ({ itemId }) =>
        act(() => {
          if (!offersClose(row(itemId).item)) throw new Error('Sagelight closes only your own PRs.');
          removePr(itemId);
        }),
    },
    terminals: {
      spawn: ({ profile, cwd }) => reply(startSession(profile, cwd ?? HOME)),
      pickUp: async ({ itemId }) => {
        await wait(LATENCY_MS);
        const { item } = row(itemId);
        if (item.kind !== 'jira') throw new Error('Start picks up Jira tickets only');
        const profile: TerminalProfile = {
          kind: 'claude',
          prompt: `/personal_scripts:pick-up-ticket ${item.externalId}`,
        };
        const session = startSession(profile, cwdFor(item), { title: item.externalId, itemId });
        showTerminalWindow();
        return structuredClone(session);
      },
      handoff: async ({ itemId, kind }) => {
        await wait(LATENCY_MS);
        const { item } = row(itemId);
        const title = `${kind}: ${item.externalId}`;
        const session = startSession({ kind: 'claude' }, cwdFor(item), { title, itemId, handoff: kind });
        showTerminalWindow();
        return structuredClone(session);
      },
      list: () => reply([...sessions.values()]),
      write: (id, data) => terminalEvents.emit({ type: 'data', id, data: data === '\r' ? '\r\n$ ' : data }),
      resize: () => {},
      kill: (id) =>
        act(() => {
          if (!sessions.delete(id)) throw new Error(`no session ${id}`);
          terminalEvents.emit({ type: 'exit', id, exitCode: 0 });
          terminalEvents.emit({ type: 'closed', id });
          terminalWindow.emit(windowState());
        }),
      onEvent: terminalEvents.on,
      showWindow: () => act(showTerminalWindow),
      windowState: () => reply(windowState()),
      onWindowState: terminalWindow.on,
    },
    settings: {
      get: () => reply(settings),
      update: async (patch) => {
        await act(() => {
          settings = { ...settings, ...patch };
        });
        return structuredClone(settings);
      },
      setApiKey: async (key) => {
        await act(() => {
          settings = { ...settings, hasApiKey: key !== null && key !== '' };
        });
        return structuredClone(settings);
      },
      checkPrerequisites: () => reply(seedPrerequisites()),
      pickFolder: () => reply(`${HOME}/git/picked-folder`),
    },
  };
}
