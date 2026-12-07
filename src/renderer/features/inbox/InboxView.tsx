import { useEffect, useState } from 'react';
import type { InboxEntry, InboxSnapshot, ItemId } from '@shared/domain';
import { sagelight } from '../../api';
import type { ViewProps } from '../../shell/navigation';
import { Button } from '../../ui/Button';
import { InlineError } from '../../ui/InlineError';
import { PageHeader } from '../../ui/PageHeader';
import { errorMessage } from '../../ui/remote';
import { useNow } from '../../ui/useNow';
import { FilterBar } from './FilterBar';
import { HANDOFFS } from './handoffs';
import { InboxHeader } from './InboxHeader';
import { InboxRow, type RowActions, type RowNotice, type RowPanel } from './InboxRow';
import { KeyHints } from './KeyHints';
import { commandForKey, type InboxCommand } from './keymap';
import { offersMerge } from './merge';
import { countHidden, DEFAULT_FILTERS, isHidden, selectVisibleEntries, type InboxFilters } from './selectors';
import { toIsoDate } from './snooze';
import { useInboxSnapshot } from './useInboxSnapshot';

/** Size for sessions started from the inbox; the terminal panel refits when it attaches. */
const SESSION_SIZE = { cols: 120, rows: 30 };
const NO_FOLDER = 'No folder picked, so nothing started.';

/** A text field or menu owns every key; a focused button or link owns Enter and Space. */
function ownsKey(event: KeyboardEvent): boolean {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return false;
  if (target.closest('input, textarea, select, [contenteditable="true"], [role="menu"]')) return true;
  return (event.key === 'Enter' || event.key === ' ') && target.closest('button, a') !== null;
}

export function InboxView({ navigate }: ViewProps) {
  const { state, retry } = useInboxSnapshot();
  switch (state.status) {
    case 'loading':
      return (
        <>
          <PageHeader title="Inbox" />
          <p className="p-4 text-meta text-fg-faint">Loading the inbox…</p>
        </>
      );
    case 'error':
      return (
        <>
          <PageHeader title="Inbox" />
          <div className="p-4">
            <InlineError title="Couldn't load the inbox" message={state.message} onRetry={retry} />
          </div>
        </>
      );
    case 'ready':
      return <Inbox snapshot={state.value} navigate={navigate} />;
  }
}

function Inbox({ snapshot, navigate }: { snapshot: InboxSnapshot } & ViewProps) {
  const now = useNow();
  const [filters, setFilters] = useState<InboxFilters>(DEFAULT_FILTERS);
  const [selectedId, setSelectedId] = useState<ItemId | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<ItemId>>(() => new Set());
  const [open, setOpen] = useState<{ itemId: ItemId; panel: RowPanel } | null>(null);
  const [notice, setNotice] = useState<RowNotice | null>(null);
  const [busyId, setBusyId] = useState<ItemId | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const visible = selectVisibleEntries(snapshot, filters);
  const selected = visible.find((entry) => entry.item.id === selectedId) ?? visible[0] ?? null;
  const hiddenCount = countHidden(snapshot);

  const refresh = () => {
    setRefreshError(null);
    sagelight.inbox.refresh().catch((error: unknown) => setRefreshError(errorMessage(error)));
  };

  /** Runs one row action. Success closes the row's panel; failure keeps it and shows the error on the row. */
  async function run(entry: InboxEntry, action: () => Promise<string | null>, thenSelect?: ItemId) {
    if (busyId) return;
    const id = entry.item.id;
    setBusyId(id);
    setNotice(null);
    try {
      const done = await action();
      setOpen(null);
      setNotice(done ? { itemId: id, tone: 'info', text: done } : null);
      if (thenSelect) setSelectedId(thenSelect);
    } catch (error) {
      setNotice({ itemId: id, tone: 'error', text: errorMessage(error) });
    } finally {
      setBusyId(null);
    }
  }

  /** For actions that move the row out of the current list: selection moves to its neighbour. */
  const neighbourOf = (entry: InboxEntry): ItemId | undefined => {
    const index = visible.indexOf(entry);
    return (visible[index + 1] ?? visible[index - 1])?.item.id;
  };

  const actions: RowActions = {
    select: setSelectedId,
    toggleDetails: (id) => {
      setSelectedId(id);
      setExpanded((previous) => {
        const next = new Set(previous);
        if (!next.delete(id)) next.add(id);
        return next;
      });
    },
    openPanel: (id, panel) => {
      setSelectedId(id);
      setOpen({ itemId: id, panel });
    },
    closePanel: () => setOpen(null),
    bump: (entry, direction, reason, toEdge) =>
      void run(entry, async () => {
        await sagelight.feedback.bump({ itemId: entry.item.id, direction, reason, toEdge });
        return null;
      }),
    park: (entry, reason) =>
      void run(
        entry,
        async () => {
          await sagelight.itemState.park(entry.item.id, reason);
          return null;
        },
        neighbourOf(entry),
      ),
    snooze: (entry, until) =>
      void run(
        entry,
        async () => {
          await sagelight.itemState.snooze(entry.item.id, toIsoDate(until));
          return null;
        },
        neighbourOf(entry),
      ),
    restore: (entry) =>
      void run(
        entry,
        async () => {
          await sagelight.itemState.restore(entry.item.id);
          return null;
        },
        neighbourOf(entry),
      ),
    start: (entry) =>
      void run(entry, async () => {
        const session = await sagelight.terminals.openItemInClaude({ itemId: entry.item.id, ...SESSION_SIZE });
        return session ? `Started “${session.title}”. It is in the sessions list.` : NO_FOLDER;
      }),
    handoff: (entry, kind) =>
      void run(entry, async () => {
        const session = await sagelight.terminals.handoff({ itemId: entry.item.id, kind, ...SESSION_SIZE });
        return session ? `${HANDOFFS[kind].label}: handed to “${session.title}”.` : NO_FOLDER;
      }),
    merge: (entry, method) =>
      void run(
        entry,
        async () => {
          await sagelight.pullRequests.merge({ itemId: entry.item.id, method });
          return `Merged ${entry.item.externalId}.`;
        },
        neighbourOf(entry),
      ),
    openLink: (entry) =>
      void run(entry, async () => {
        await sagelight.inbox.openExternal(entry.item.id);
        return null;
      }),
    dismissNotice: () => setNotice(null),
  };

  const step = (delta: number) => {
    const index = selected ? visible.indexOf(selected) : -1;
    const next = visible[Math.min(Math.max(index + delta, 0), visible.length - 1)];
    if (next) setSelectedId(next.item.id);
  };
  const openOnSelected = (panel: RowPanel) => {
    if (selected && !isHidden(selected)) actions.openPanel(selected.item.id, panel);
  };
  const onSelected = (action: (entry: InboxEntry) => void) => () => {
    if (selected) action(selected);
  };
  const commands: Record<InboxCommand, () => void> = {
    next: () => step(1),
    previous: () => step(-1),
    'toggle-details': onSelected((entry) => actions.toggleDetails(entry.item.id)),
    'bump-up': () => openOnSelected({ kind: 'bump', direction: 'up' }),
    'bump-down': () => openOnSelected({ kind: 'bump', direction: 'down' }),
    park: () => openOnSelected({ kind: 'park' }),
    snooze: () => openOnSelected({ kind: 'snooze' }),
    merge: () => {
      if (selected && offersMerge(selected.item)) openOnSelected({ kind: 'merge' });
    },
    start: onSelected(actions.start),
    open: onSelected(actions.openLink),
    refresh,
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { key, metaKey, ctrlKey, altKey } = event;
      const command = commandForKey({ key, metaKey, ctrlKey, altKey, editing: ownsKey(event) });
      if (!command) return;
      event.preventDefault();
      commands[command]();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <InboxHeader
        snapshot={snapshot}
        activeCount={snapshot.entries.length - hiddenCount}
        now={now}
        refreshError={refreshError}
        onRefresh={refresh}
        onDismissRefreshError={() => setRefreshError(null)}
        navigate={navigate}
      />
      <FilterBar filters={filters} hiddenCount={hiddenCount} onChange={setFilters} />
      <div data-popover-bounds className="min-h-0 flex-1 overflow-auto">
        {visible.length === 0 ? (
          <EmptyState
            snapshot={snapshot}
            filters={filters}
            onRefresh={refresh}
            onClearFilters={() => setFilters(DEFAULT_FILTERS)}
          />
        ) : (
          <ul aria-label={filters.hidden ? 'Hidden items' : 'Inbox items'}>
            {visible.map((entry) => {
              const id = entry.item.id;
              return (
                <InboxRow
                  key={id}
                  entry={entry}
                  selected={entry === selected}
                  expanded={expanded.has(id)}
                  panel={open?.itemId === id ? open.panel : null}
                  busy={busyId === id}
                  notice={notice?.itemId === id ? notice : null}
                  now={now}
                  actions={actions}
                />
              );
            })}
          </ul>
        )}
      </div>
      <KeyHints />
    </div>
  );
}

interface EmptyStateProps {
  snapshot: InboxSnapshot;
  filters: InboxFilters;
  onRefresh: () => void;
  onClearFilters: () => void;
}

function EmptyState({ snapshot, filters, onRefresh, onClearFilters }: EmptyStateProps) {
  const [title, body, action] =
    snapshot.entries.length === 0
      ? [
          'Nothing here yet',
          'Refresh pulls work from Jira, Slack and GitHub and ranks it.',
          { label: 'Refresh', onClick: onRefresh },
        ]
      : filters.hidden
        ? [
            'Nothing parked or snoozed',
            'Park (p) hides an item until it changes. Snooze (s) hides it until a time you pick.',
            null,
          ]
        : [
            'Nothing matches these filters',
            'Hidden items live under the Hidden filter.',
            { label: 'Clear filters', onClick: onClearFilters },
          ];
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
      <p className="text-ui text-fg">{title}</p>
      <p className="max-w-sm text-meta text-fg-faint">{body}</p>
      {action && (
        <Button onClick={action.onClick} className="mt-1">
          {action.label}
        </Button>
      )}
    </div>
  );
}
