import { useEffect, useState, type ReactNode } from 'react';
import type { IntakeEntry, IntakeSnapshot, ItemId, LaunchPlan, LaunchPurpose, LaunchResult } from '@shared/domain';
import { sagelight } from '../../api';
import type { ViewProps } from '../../shell/navigation';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { InlineError } from '../../ui/InlineError';
import { PageHeader } from '../../ui/PageHeader';
import { errorMessage } from '../../ui/remote';
import { useNow } from '../../ui/useNow';
import { FilterBar } from './FilterBar';
import { focusGroups, shownEntries, shownGroups, showsGroupHeaders, type ShownGroup } from './focus';
import { FocusBar } from './FocusBar';
import { IntakeHeader } from './IntakeHeader';
import { IntakeRow, type RowActions, type RowNotice, type RowPanel } from './IntakeRow';
import { offersStart, TERMINAL_APP_LABEL } from './item-launch';
import { KeyHints } from './KeyHints';
import { commandForKey, type IntakeCommand } from './keymap';
import { offersMerge } from './merge';
import { GROUP_PRESENTATION } from './presentation';
import { countHidden, DEFAULT_FILTERS, isHidden, selectVisibleEntries, type IntakeFilters } from './selectors';
import { toIsoDate } from './snooze';
import { useCollapsedGroups, useFocus } from './useListSetting';
import { useIntakeSnapshot } from './useIntakeSnapshot';

const NO_FOLDER = 'No folder picked, so nothing started.';
const opened = ({ app, title, folder }: LaunchResult): string =>
  `Opened ${title} in ${TERMINAL_APP_LABEL[app]}, in ${folder}.`;

/** A text field or menu owns every key; a focused button or link owns Enter and Space. */
function ownsKey(event: KeyboardEvent): boolean {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return false;
  if (target.closest('input, textarea, select, [contenteditable="true"], [role="menu"]')) return true;
  return (event.key === 'Enter' || event.key === ' ') && target.closest('button, a') !== null;
}

export function IntakeView({ navigate }: ViewProps) {
  const { state, retry } = useIntakeSnapshot();
  const focus = useFocus();
  const collapsed = useCollapsedGroups();
  if (state.status === 'error') {
    return (
      <>
        <PageHeader title="Intake" />
        <div className="p-4">
          <InlineError title="Couldn't load Intake" message={state.message} onRetry={retry} />
        </div>
      </>
    );
  }
  // Wait for the focus and the collapsed groups too, so Intake never opens in one layout and then jumps.
  if (state.status === 'loading' || focus.value === null || collapsed.value === null) {
    return (
      <>
        <PageHeader title="Intake" />
        <p className="p-4 text-meta text-fg-faint">Loading Intake…</p>
      </>
    );
  }
  return (
    <Intake
      snapshot={state.value}
      focus={{ ...focus, value: focus.value }}
      collapsed={{ ...collapsed, value: collapsed.value }}
      navigate={navigate}
    />
  );
}

/** A list setting once it has loaded. */
type Loaded<T extends { value: unknown }> = T & { value: NonNullable<T['value']> };

interface IntakeProps extends ViewProps {
  snapshot: IntakeSnapshot;
  focus: Loaded<ReturnType<typeof useFocus>>;
  collapsed: Loaded<ReturnType<typeof useCollapsedGroups>>;
}

function Intake({ snapshot, focus, collapsed, navigate }: IntakeProps) {
  const now = useNow();
  const [filters, setFilters] = useState<IntakeFilters>(DEFAULT_FILTERS);
  const [selectedId, setSelectedId] = useState<ItemId | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<ItemId>>(() => new Set());
  const [open, setOpen] = useState<{ itemId: ItemId; panel: RowPanel } | null>(null);
  const [notice, setNotice] = useState<RowNotice | null>(null);
  const [busyId, setBusyId] = useState<ItemId | null>(null);
  const [planningId, setPlanningId] = useState<ItemId | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const visible = selectVisibleEntries(snapshot, filters);
  const groups = shownGroups(focusGroups(visible, focus.value), collapsed.value);
  const headers = showsGroupHeaders(groups);
  /** The order the list shows and j/k walk: the groups one after another, without the collapsed ones' rows. */
  const ordered = shownEntries(groups);
  const selected = ordered.find((entry) => entry.item.id === selectedId) ?? ordered[0] ?? null;
  const hiddenCount = countHidden(snapshot);

  const refresh = () => {
    setRefreshError(null);
    sagelight.intake.refresh().catch((error: unknown) => setRefreshError(errorMessage(error)));
  };

  /** Runs one row action. Success closes the row's panel; failure keeps it and shows the error on the row. */
  async function run(entry: IntakeEntry, action: () => Promise<string | null>, thenSelect?: ItemId) {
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

  /** Start and the hand-offs: find the folder, then ask the owner to confirm it on the row. */
  async function planLaunch(entry: IntakeEntry, purpose: LaunchPurpose) {
    if (busyId) return;
    const itemId = entry.item.id;
    const found: { plan?: LaunchPlan } = {};
    setPlanningId(itemId);
    await run(entry, async () => {
      found.plan = await sagelight.launches.plan({ itemId, purpose });
      return null;
    });
    setPlanningId(null);
    if (found.plan) {
      setSelectedId(itemId);
      setOpen({ itemId, panel: { kind: 'launch', plan: found.plan } });
    }
  }

  /** For actions that move the row out of the current list: selection moves to its neighbour. */
  const neighbourOf = (entry: IntakeEntry): ItemId | undefined => {
    const index = ordered.indexOf(entry);
    return (ordered[index + 1] ?? ordered[index - 1])?.item.id;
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
    start: (entry) => void planLaunch(entry, 'pick-up'),
    handoff: (entry, kind) => void planLaunch(entry, kind),
    confirmLaunch: (entry, plan, choice) => {
      if (choice === 'no') {
        setOpen(null);
        sagelight.launches.discard(plan.token).catch(() => {});
      } else if (choice === 'yes') {
        void run(entry, async () => opened(await sagelight.launches.launch(plan.token)));
      } else {
        void run(entry, async () => {
          const result = await sagelight.launches.launchElsewhere(plan.token);
          return result ? opened(result) : NO_FOLDER;
        });
      }
    },
    pullRequest: (entry, action) =>
      void run(
        entry,
        async () => {
          const itemId = entry.item.id;
          if (action.type === 'close') {
            await sagelight.pullRequests.close({ itemId });
            return `Closed ${entry.item.externalId} without merging.`;
          }
          await sagelight.pullRequests.merge({ itemId, method: action.method });
          return `Merged ${entry.item.externalId}.`;
        },
        neighbourOf(entry),
      ),
    openLink: (entry) =>
      void run(entry, async () => {
        await sagelight.intake.openExternal(entry.item.id);
        return null;
      }),
    dismissNotice: () => setNotice(null),
  };

  const step = (delta: number) => {
    const index = selected ? ordered.indexOf(selected) : -1;
    const next = ordered[Math.min(Math.max(index + delta, 0), ordered.length - 1)];
    if (next) setSelectedId(next.item.id);
  };
  const openOnSelected = (panel: RowPanel) => {
    if (selected && !isHidden(selected)) actions.openPanel(selected.item.id, panel);
  };
  const onSelected = (action: (entry: IntakeEntry) => void) => () => {
    if (selected) action(selected);
  };
  const commands: Record<IntakeCommand, () => void> = {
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
    start: () => {
      if (selected && offersStart(selected.item)) actions.start(selected);
    },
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
      <IntakeHeader
        snapshot={snapshot}
        activeCount={snapshot.entries.length - hiddenCount}
        now={now}
        refreshError={refreshError}
        onRefresh={refresh}
        onDismissRefreshError={() => setRefreshError(null)}
        navigate={navigate}
      />
      <FocusBar
        focus={focus.value}
        entries={visible}
        error={focus.error ?? collapsed.error}
        onToggle={focus.toggle}
        onDismissError={() => {
          focus.dismissError();
          collapsed.dismissError();
        }}
      />
      <FilterBar filters={filters} hiddenCount={hiddenCount} onChange={setFilters} />
      <div data-popover-bounds className="min-h-0 flex-1 overflow-auto">
        {groups.length === 0 ? (
          <EmptyState
            snapshot={snapshot}
            filters={filters}
            onRefresh={refresh}
            onClearFilters={() => setFilters(DEFAULT_FILTERS)}
          />
        ) : (
          <ul aria-label={filters.hidden ? 'Hidden items' : 'Intake items'}>
            {groups.map((group) => (
              <Group key={group.id} group={group} header={headers} onToggle={() => collapsed.toggle(group.id)}>
                {group.entries.map((entry) => {
                  const id = entry.item.id;
                  return (
                    <IntakeRow
                      key={id}
                      entry={entry}
                      selected={entry === selected}
                      expanded={expanded.has(id)}
                      panel={open?.itemId === id ? open.panel : null}
                      busy={busyId === id}
                      notice={notice?.itemId === id ? notice : null}
                      now={now}
                      planning={planningId === id}
                      actions={actions}
                    />
                  );
                })}
              </Group>
            ))}
          </ul>
        )}
      </div>
      <KeyHints />
    </div>
  );
}

interface GroupProps {
  group: ShownGroup;
  header: boolean;
  onToggle: () => void;
  children: ReactNode;
}

/**
 * A group's rows, under a header that says why they sit here. Clicking anywhere on the header collapses or expands
 * the group; its button carries the state for the keyboard and screen readers. The rows stay items of the one list.
 */
function Group({ group, header, onToggle, children }: GroupProps) {
  const { label, hint } = GROUP_PRESENTATION[group.id];
  return (
    <>
      {header && (
        <li
          role="presentation"
          onClick={onToggle}
          className="flex h-7 cursor-pointer items-end gap-2 border-b border-line-soft px-4 pb-1 select-none hover:bg-panel"
        >
          <h3 className="font-display text-micro font-semibold tracking-wider text-fg-muted uppercase">
            <button
              type="button"
              aria-expanded={!group.collapsed}
              title={group.collapsed ? `Show ${label}` : `Hide ${label}`}
              className="-ml-3.5 flex items-center gap-0.5 rounded uppercase outline-none focus-visible:ring-1 focus-visible:ring-accent-500"
            >
              <Icon name={group.collapsed ? 'chevron-right' : 'chevron-down'} size={12} className="text-fg-faint" />
              {label}
            </button>
          </h3>
          <span className="text-micro text-fg-faint">{hint}</span>
          <span className="ml-auto text-micro text-fg-faint tabular-nums">{group.entries.length}</span>
        </li>
      )}
      {!group.collapsed && children}
    </>
  );
}

interface EmptyStateProps {
  snapshot: IntakeSnapshot;
  filters: IntakeFilters;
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
