// A complete in-memory SagelightApi, so the renderer runs in a plain browser with invented data.
// How to run it: README.md in this folder. Nothing here opens a browser, a folder or a terminal.

import type {
  BumpDirection,
  TerminalApp,
  FeedbackId,
  IntakeItem,
  IntakeSnapshot,
  IsoDate,
  OwnerPin,
  ItemId,
  ItemVisibility,
  LaunchPlan,
  LaunchPurpose,
  LaunchToken,
  PriorityFeedback,
  Ranking,
  SourceId,
} from '@shared/domain';
import type { SagelightApi, Unsubscribe } from '@shared/ipc';
import { parentTicketOf, projectsOf, reviewSessionTitle, ticketOfPullRequest } from '@shared/jira-keys';
import { PET_IDS, PET_KEYS } from '@shared/pets';
import { mergeAvailability, offersClose } from '../features/intake/merge';
import { createFakePlanning } from './fake-planning';
import {
  assistantAddition,
  refreshedEntries,
  seed,
  seedPrerequisites,
  seedSettings,
  type FakeScenario,
  type SeedEntry,
} from './seed';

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
  addedAt: IsoDate | null;
  pin?: OwnerPin;
}

const toRow = (entry: SeedEntry): Row => ({
  item: entry.item,
  ranking: { score: entry.score, horizon: entry.horizon, rationale: entry.rationale },
  visibility: entry.visibility,
  changedSincePark: entry.changedSincePark,
  addedAt: null,
});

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
  const plans = new Map<LaunchToken, LaunchPlan>();
  /** The sessions "open" in the worker app: PLAT-482 has one from before, so Resume shows. */
  const open: Record<ItemId, LaunchPurpose[]> = { ['jira:PLAT-482' as ItemId]: ['pick-up'] };
  let sequence = 0;

  const snapshots = emitter<IntakeSnapshot>();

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
        const { item, ranking, visibility, changedSincePark, addedAt, pin } = row(id);
        const active = feedback.filter((entry) => entry.itemId === id && entry.active);
        return {
          item,
          ranking: { ...ranking, rank: index + 1 },
          visibility,
          feedback: active,
          changedSincePark,
          addedAt,
          ...(pin && { pin }),
        };
      }),
    };
  }
  const publish = () => snapshots.emit(snapshot());

  /** A mutation that lands after an IPC-like delay; a bad id rejects the promise. */
  async function act<T = void>(change: () => T): Promise<T> {
    await wait(LATENCY_MS);
    return change();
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

  /** The launch's tab or Space name, as main gives it. */
  function titleOf(item: IntakeItem, purpose: LaunchPlan['purpose']): string {
    if (purpose === 'qa') return `QA ${item.externalId}`;
    const projects = projectsOf([...rows.values()].map((r) => r.item));
    if (purpose === 'review') return reviewSessionTitle(item, projects);
    if (purpose === 'review-comments')
      return `Review Comments: ${ticketOfPullRequest(item, projects) ?? item.externalId}`;
    return item.kind === 'jira' ? item.externalId : item.title;
  }

  /** Pretends Claude picked a repo: the saved folder for the item's key, else `~/git/<repo or project>`. */
  function folderFor(item: IntakeItem): string | null {
    const mapped = item.workspaceKey ? settings.workspaceMap[item.workspaceKey] : undefined;
    if (mapped) return mapped;
    const name = item.workspaceKey?.split('/').at(-1)?.toLowerCase();
    return name ? `${HOME}/git/${name}` : null;
  }

  function plan(itemId: ItemId, purpose: LaunchPlan['purpose'], app?: TerminalApp): LaunchPlan {
    const { item } = row(itemId);
    const offered =
      purpose === 'pick-up'
        ? item.kind === 'jira' || item.kind === 'slack'
        : purpose === 'qa'
          ? item.kind === 'jira'
          : item.kind === 'github-pr' && item.metadata.role === (purpose === 'review' ? 'review-requested' : 'author');
    if (!offered) throw new Error(`Not offered on ${item.kind} items.`);
    const folder = folderFor(item);
    const made: LaunchPlan = {
      token: `fake-launch-${++sequence}` as LaunchToken,
      itemId,
      purpose,
      title: titleOf(item, purpose),
      folder,
      folderLabel: folder?.replace(HOME, '~') ?? null,
      why: folder ? 'The fake planner matched the workspace key.' : 'The fake planner found nothing to match.',
      app: app ?? settings.terminalApp,
      project: null,
    };
    plans.set(made.token, made);
    return made;
  }

  function opened(token: LaunchToken, folder: string | null) {
    const found = plans.get(token);
    if (!found) throw new Error('That launch expired. Press Start again.');
    if (!folder) throw new Error('No folder to open yet. Use Select Path.');
    plans.delete(token);
    (open[found.itemId] ??= []).push(found.purpose);
    console.info(`[fake api] would open Claude in ${settings.terminalApp}`, found.title, folder);
    return { app: found.app, title: found.title, folder: folder.replace(HOME, '~') };
  }

  function refresh() {
    refreshing ??= runRefresh().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  return {
    intake: {
      getSnapshot: () => reply(snapshot()),
      refresh,
      // The fake's sources are pretend, so one source refreshes like all of them.
      refreshSource: () => refresh(),
      // Nothing stands behind the fake's items, so reading one again finds it as it was.
      refreshItem: (id) => act(() => void row(id)),
      onSnapshot: snapshots.on,
      openExternal: (id) => act(() => console.info('[fake api] would open', row(id).item.url)),
      openReviewRequest: (id) =>
        act(() => console.info('[fake api] would open', row(id).item.metadata.reviewRequestUrl)),
      // The fake has no sources behind it, so a removed item always leaves.
      removeAdded: (id) =>
        act(() => {
          if (row(id).addedAt === null) return;
          rows.delete(id);
          order = order.filter((other) => other !== id);
        }),
      setPinned: ({ itemId, pinned }) =>
        act(() => {
          update(itemId, { pin: { pinned, at: new Date().toISOString() as IsoDate } });
          publish();
        }),
      // Nothing stands behind the fake, so any PR link or Jira key adds the same pretend ticket.
      addReference: async ({ reference }) => {
        await wait(LATENCY_MS * 4);
        if (!/github\.com\/.+\/pull\/\d+|^[a-z][a-z0-9_]*-\d+$/i.test(reference.trim())) {
          throw new Error('Paste a GitHub PR link or a Jira ticket key, such as PLAT-123.');
        }
        const addition = assistantAddition(clock());
        const already = rows.get(addition.id)?.addedAt != null;
        if (!rows.has(addition.id)) order = [addition.id, ...order];
        rows.set(addition.id, {
          item: addition,
          ranking: { score: 70, horizon: 'short', rationale: 'You added it.' },
          visibility: { state: 'active' },
          changedSincePark: false,
          addedAt: iso(clock()),
          pin: { pinned: true, at: iso(clock()) },
        });
        publish();
        return { itemId: addition.id, title: addition.title, already };
      },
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
    assistant: {
      ask: async ({ prompt }) => {
        await wait(LATENCY_MS * 8);
        const addition = assistantAddition(clock());
        const adds = /\badd\b/i.test(prompt) && !rows.has(addition.id);
        if (adds) {
          rows.set(addition.id, {
            item: addition,
            ranking: { score: 70, horizon: 'short', rationale: 'You added it from the prompt bar.' },
            visibility: { state: 'active' },
            changedSincePark: false,
            addedAt: iso(clock()),
          });
          order = [addition.id, ...order];
          publish();
        }
        return {
          answer: [
            'PLAT-482 is at the top: the Safari login timeout is due tomorrow and blocks the 4.2 release.',
            '',
            'Also waiting on you:',
            '- Ravi Patel asked about the on-call handoff doc in a DM (100%).',
            '- northwind/api#1287 needs your review; Mira is blocked on it.',
            ...(adds ? ['', 'I found WEB-412, the double-submit on checkout, and added it.'] : []),
          ].join('\n'),
          added: adds ? 1 : 0,
          dropped: 0,
        };
      },
      stop: async () => {},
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
      markReady: ({ itemId }) =>
        act(() => {
          const { item } = row(itemId);
          if (item.metadata.draft !== true || item.metadata.role !== 'author') {
            throw new Error(`${item.externalId} is not your draft, so Sagelight will not mark it ready.`);
          }
          update(itemId, { item: { ...item, metadata: { ...item.metadata, draft: false } } });
          publish();
          return { channel: settings.reviewChannel };
        }),
      copyReviewRequest: () => act(() => ({ channel: settings.reviewChannel })),
    },
    launches: {
      run: async ({ itemId, purpose, app }) => {
        const { item } = row(itemId);
        // As main: a PR's action goes to the session open on its ticket, else to its own for the action.
        const items = [...rows.values()].map((r) => r.item);
        const parent = parentTicketOf(item, items);
        const into = parent && open[parent.id]?.length ? parent : open[itemId]?.includes(purpose) ? item : null;
        if (item.kind === 'github-pr' && into) {
          await wait(LATENCY_MS);
          const title = titleOf(into, open[into.id]![0]!);
          console.info(`[fake api] would hand ${purpose} on ${item.externalId} to`, title);
          // The Workspace and iTerm type the message in; Herdr switches to the session with it on the clipboard.
          return { kind: settings.terminalApp === 'herdr' ? 'copied' : 'sent', app: settings.terminalApp, title };
        }
        // Claude takes a moment to pick the repo.
        await wait(LATENCY_MS * 8);
        return { kind: 'plan', plan: structuredClone(plan(itemId, purpose, app)) };
      },
      launch: async (token) => {
        await wait(LATENCY_MS);
        return opened(token, plans.get(token)?.folder ?? null);
      },
      launchElsewhere: async (token) => {
        await wait(LATENCY_MS);
        return opened(token, `${HOME}/git/picked-by-hand`);
      },
      createProject: async ({ token, name }) => {
        await wait(LATENCY_MS);
        if (!/^[A-Za-z0-9._-]+$/.test(name))
          throw new Error('Name it with letters, digits, dots, dashes or underscores.');
        return opened(token, `${HOME}/git/multirepo_projects/${name}`);
      },
      discard: (token) =>
        act(() => {
          plans.delete(token);
        }),
      sessions: async () => structuredClone(open),
      resume: async ({ itemId, purpose }) => {
        await wait(LATENCY_MS);
        const found = purpose ?? open[itemId]?.at(-1);
        if (!found || !open[itemId]?.includes(found))
          throw new Error('The Claude session has closed. Press Start again.');
        const { item } = row(itemId);
        console.info(`[fake api] would switch to ${settings.terminalApp}`, item.externalId);
        return { app: settings.terminalApp, title: titleOf(item, found) };
      },
    },
    maintenance: {
      worktrees: () =>
        reply({
          worktrees: [
            {
              repo: `${HOME}/git/web`,
              path: `${HOME}/git/web/.claude/worktrees/agent-a1b2`,
              branch: 'worktree-agent-a1b2',
              lastUsed: iso(new Date(clock().getTime() - 12 * 86_400_000)),
              sizeBytes: 412_000_000,
              prunable: false,
            },
          ],
          totalBytes: 412_000_000,
        }),
      clearWorktrees: () => reply({ removed: [], skipped: [], freedBytes: 0 }),
      tempFiles: () => reply({ folder: '/private/tmp/claude-501', entries: [], totalBytes: 0 }),
      clearTempFiles: () => reply({ removed: [], skipped: [], freedBytes: 0 }),
      docker: () => reply({ available: false, reason: 'Docker is not running (fake).' }),
      pruneDockerImages: () => reply({ reclaimed: '0B' }),
      finishedWindows: () => reply([]),
      closeWindows: () => reply({ closed: [], failed: [] }),
    },
    // The browser fake has no terminals; the Workspace shows empty.
    workspace: {
      snapshot: () => reply({ spaces: [] }),
      attach: () => reply(''),
      addShell: () => Promise.reject(new Error('The fake has no terminals.')),
      resume: () => Promise.reject(new Error('The fake has no terminals.')),
      closeTab: () => reply(undefined),
      closeSpace: () => reply(undefined),
      write: () => {},
      resize: () => {},
      onChanged: () => () => {},
      onData: () => () => {},
      onReveal: () => () => {},
    },
    tickets: {
      closeWontDo: ({ itemId, comment }) =>
        act(() => {
          const { item } = row(itemId);
          if (item.kind !== 'jira') throw new Error(`${item.externalId} is not a Jira ticket.`);
          console.info('[fake api] would comment and close as Won’t Do', item.externalId, comment);
          removePr(itemId);
        }),
      moveTicket: ({ itemId, to }) =>
        act(() => {
          const { item } = row(itemId);
          if (item.kind !== 'jira') throw new Error(`${item.externalId} is not a Jira ticket.`);
          console.info('[fake api] would move', item.externalId, 'to', to);
        }),
      stepTicket: ({ itemId, to }) =>
        act(() => {
          const { item } = row(itemId);
          if (item.kind !== 'jira') throw new Error(`${item.externalId} is not a Jira ticket.`);
          console.info('[fake api] would step', item.externalId, 'to', to);
        }),
      assignTicket: ({ itemId, assignee }) =>
        act(() => {
          const { item } = row(itemId);
          if (item.kind !== 'jira') throw new Error(`${item.externalId} is not a Jira ticket.`);
          console.info('[fake api] would assign', item.externalId, 'to', assignee?.accountId ?? 'Unassigned');
        }),
      sprintPeople: () =>
        act(() => [
          { accountId: 'acct-ana', displayName: 'Ana Ortiz' },
          { accountId: 'acct-sam', displayName: 'Sam Quinn' },
        ]),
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
      setJiraToken: async (token) => {
        await act(() => {
          settings = { ...settings, hasJiraToken: token !== null && token.trim() !== '' };
        });
        return structuredClone(settings);
      },
      testJira: () =>
        reply(
          settings.jira.site && settings.jira.email && settings.hasJiraToken
            ? { ok: true as const, displayName: 'Owner Invented' }
            : { ok: false as const, message: 'Set the site, email and token first.' },
        ),
      checkPrerequisites: () => reply(seedPrerequisites()),
      pickFolder: () => reply(`${HOME}/git/picked-folder`),
      unlockPet: async (key) => {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key.trim().toLowerCase()));
        const pet = PET_KEYS[[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')];
        if (pet === undefined) return reply({ ok: false as const });
        const unlockedPets = PET_IDS.filter((id) => id === pet || settings.unlockedPets.includes(id));
        settings = { ...settings, unlockedPets, pet };
        return reply({ ok: true as const, pet, settings: structuredClone(settings) });
      },
    },
    planning: createFakePlanning(clock),
  };
}
