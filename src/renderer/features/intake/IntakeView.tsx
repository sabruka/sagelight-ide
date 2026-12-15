import { IDE_STATUS_LABEL, STEP_LABEL } from '@shared/statuses';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { projectsOf } from '@shared/jira-keys';
import {
  SLACK_SHOWN,
  type IntakeEntry,
  type IntakeSnapshot,
  type ItemId,
  type LaunchPlan,
  type LaunchPurpose,
  type TerminalApp,
  type LaunchResult,
  type ResumeResult,
  type RowControls,
  type SourceId,
} from '@shared/domain';
import { sagelight } from '../../api';
import type { ViewProps } from '../../shell/navigation';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { InlineError } from '../../ui/InlineError';
import { PageHeader } from '../../ui/PageHeader';
import { errorMessage } from '../../ui/remote';
import { isInside, isStrayPointer } from '../../ui/pointer';
import { useNow } from '../../ui/useNow';
import { FilterBar } from './FilterBar';
import {
  focusGroups,
  isPinned,
  shownEntries,
  shownGroups,
  showsGroupHeaders,
  slackHidden,
  workingOn,
  steppedAway,
  finishWhatYouStarted,
  type ShownGroup,
  type SlackView,
} from './focus';
import { FocusBar } from './FocusBar';
import { IntakeHeader } from './IntakeHeader';
import { IntakeRow, type RowActions, type RowNotice, type RowPanel } from './IntakeRow';
import { parentResume, primaryAction, TERMINAL_APP_LABEL, type ParentResume, type PrimaryAction } from './item-launch';
import { gatherGroups, nestingOf, relatedSets, setEdge } from './related';
import { KeyHints } from './KeyHints';
import { PromptBar } from './PromptBar';
import { commandForKey, type IntakeCommand } from './keymap';
import { GROUP_PRESENTATION } from './presentation';
import { countHidden, DEFAULT_FILTERS, isHidden, selectVisibleEntries, type IntakeFilters } from './selectors';
import { toIsoDate } from './snooze';
import { useCollapsedGroups, useFocus } from './useListSetting';
import { useIntakeSettings } from './useIntakeSettings';
import { useIntakeSnapshot } from './useIntakeSnapshot';
import { useOpenSessions } from './useOpenSessions';

/** A row with no Claude session open on it. */
const NO_SESSIONS: readonly LaunchPurpose[] = [];
const NO_FOLDER = 'No folder picked, so nothing started.';
const opened = ({ app, title, folder }: LaunchResult): string =>
  `Opened ${title} in ${TERMINAL_APP_LABEL[app]}, in ${folder}.`;
const resumed = ({ app, title }: ResumeResult): string => `Switched to ${title} in ${TERMINAL_APP_LABEL[app]}.`;
/** Where to paste a copied review request: the review channel, when one is set. */
const pasteIn = (channel: string): string => (channel === '' ? 'Paste it in Slack.' : `Paste it in #${channel}.`);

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
  const settings = useIntakeSettings();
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
  if (state.status === 'loading' || focus.value === null || collapsed.value === null || settings === null) {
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
      slack={{ show: SLACK_SHOWN, threshold: settings.slackThreshold }}
      rowControls={settings.rowControls}
      jiraSite={settings.jiraSite}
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
  /** Settings → Slack: Slack messages at or under this certainty stay out of the list. */
  slack: SlackView;
  /** Settings → Intake row buttons: which buttons each row shows. */
  rowControls: RowControls;
  /** The Jira site the API is set up for, or null: the + steps along the flow need it. */
  jiraSite: string | null;
}

function Intake({ snapshot, focus, collapsed, slack, rowControls, jiraSite, navigate }: IntakeProps) {
  const now = useNow();
  const [filters, setFilters] = useState<IntakeFilters>(DEFAULT_FILTERS);
  const [selectedId, setSelectedId] = useState<ItemId | null>(null);
  const [hoveredId, setHoveredId] = useState<ItemId | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<ItemId>>(() => new Set());
  const [open, setOpen] = useState<{ itemId: ItemId; panel: RowPanel } | null>(null);
  const [notice, setNotice] = useState<RowNotice | null>(null);
  const [busyId, setBusyId] = useState<ItemId | null>(null);
  const [planningId, setPlanningId] = useState<ItemId | null>(null);
  // Rows being read again at their source. Apart from busyId: a Claude read takes a while, and must not hold up the
  // other rows' actions.
  const [refreshingIds, setRefreshingIds] = useState<ReadonlySet<ItemId>>(() => new Set());
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const promptRef = useRef<HTMLInputElement>(null);
  const { sessions, recheck } = useOpenSessions();
  const items = snapshot.entries.map((entry) => entry.item);
  const primaryOf = (entry: IntakeEntry): PrimaryAction | null =>
    isHidden(entry) ? null : primaryAction(entry.item, items, sessions, entry.addedAt);

  const visible = selectVisibleEntries(snapshot, filters).filter((entry) => !slackHidden(entry, slack));
  // Sets count only the rows the filters show; their keys count only for Jira projects Intake knows.
  const sets = relatedSets(visible, projectsOf(items));
  const nesting = nestingOf(visible, projectsOf(items));
  const visibleById = new Map(visible.map((entry) => [entry.item.id, entry]));
  /** A PR nested under a ticket that leads with Resume gets that Resume too. */
  const resumeOf = (entry: IntakeEntry): ParentResume | null => {
    const nest = nesting.get(entry.item.id);
    const parent = nest && 'parent' in nest ? visibleById.get(nest.parent) : undefined;
    return parent ? parentResume(parent.item, primaryOf(parent)) : null;
  };
  // Green-dot rows lead each group; then a set gathers under its highest member, so one pinned or green member pulls
  // the whole set up.
  const working = (entry: IntakeEntry) => workingOn(entry, sessions);
  // A yellow dot ranks like a green one: work the owner started, off their hands for now but still on their radar.
  const started = finishWhatYouStarted(
    focusGroups(visible, focus.value),
    (entry) => working(entry) || steppedAway(entry, sessions),
  );
  const groups = shownGroups(gatherGroups(started, sets, nesting), collapsed.value);
  const headers = showsGroupHeaders(groups);
  /** The order the list shows and j/k walk: the groups one after another, without the collapsed ones' rows. */
  const ordered = shownEntries(groups);
  const selected = ordered.find((entry) => entry.item.id === selectedId) ?? ordered[0] ?? null;
  const hiddenCount = countHidden(snapshot);

  const refresh = () => {
    setRefreshError(null);
    sagelight.intake.refresh().catch((error: unknown) => setRefreshError(errorMessage(error)));
  };

  const refreshSource = (sourceId: SourceId) => {
    setRefreshError(null);
    sagelight.intake.refreshSource(sourceId).catch((error: unknown) => setRefreshError(errorMessage(error)));
  };

  /**
   * Runs one row action. Success closes the row's panel and shows the line the action returns, if any. Failure keeps
   * the panel and shows the error on the row.
   */
  async function run(entry: IntakeEntry, action: () => Promise<string | null>, thenSelect?: ItemId) {
    if (busyId) return;
    const id = entry.item.id;
    setBusyId(id);
    setNotice(null);
    try {
      const done = await action();
      setOpen(null);
      setNotice(done === null ? null : { itemId: id, tone: 'info', text: done });
      if (thenSelect) setSelectedId(thenSelect);
    } catch (error) {
      setNotice({ itemId: id, tone: 'error', text: errorMessage(error) });
    } finally {
      setBusyId(null);
    }
  }

  /** Reads one row's item again; a failure shows on the row. A row that no longer needs the owner leaves. */
  async function refreshItem(entry: IntakeEntry) {
    const id = entry.item.id;
    if (refreshingIds.has(id)) return;
    setRefreshingIds((ids) => new Set(ids).add(id));
    setNotice((current) => (current?.itemId === id ? null : current));
    try {
      await sagelight.intake.refreshItem(id);
    } catch (error) {
      setNotice({ itemId: id, tone: 'error', text: errorMessage(error) });
    } finally {
      setRefreshingIds((ids) => {
        const next = new Set(ids);
        next.delete(id);
        return next;
      });
    }
  }

  /** Start and QA: find the folder, then ask the owner to confirm it on the row. */
  async function planLaunch(entry: IntakeEntry, purpose: LaunchPurpose, app?: TerminalApp) {
    if (busyId) return;
    const itemId = entry.item.id;
    const found: { plan?: LaunchPlan } = {};
    setPlanningId(itemId);
    await run(entry, async () => {
      found.plan = await sagelight.launches.plan({ itemId, purpose, ...(app ? { app } : {}) });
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

  /** Opens Claude, then asks the worker app again, so the row turns to Resume. */
  const launched = async (result: Promise<LaunchResult | null>): Promise<string> => {
    const done = await result;
    recheck();
    return done ? opened(done) : NO_FOLDER;
  };

  const actions: RowActions = {
    select: setSelectedId,
    hover: setHoveredId,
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
    primary: (entry, action) => {
      const itemId = entry.item.id;
      if (action.kind === 'launch') void planLaunch(entry, action.purpose);
      else if (action.kind === 'merge') {
        actions.openPanel(itemId, {
          kind: 'pr-confirm',
          action: { type: 'merge', method: action.method },
          // A ticket's linked PR; the row's own PR needs no `pr`, so it leaves the list once merged.
          pr: action.pr.id === itemId ? undefined : action.pr,
        });
      } else if (action.kind === 'mark-ready') {
        actions.openPanel(itemId, { kind: 'ready-confirm', pr: action.pr });
      } else if (action.kind === 'merge-blocked') {
        // Disabled: its hover card says why.
      } else if (action.kind === 'remove') {
        actions.removeAdded(entry);
      } else {
        void run(entry, async () => {
          try {
            return resumed(await sagelight.launches.resume({ itemId, purpose: action.purpose }));
          } finally {
            recheck();
          }
        });
      }
    },
    resumeParent: (entry, { ticket, purpose }) =>
      void run(entry, async () => {
        try {
          return resumed(await sagelight.launches.resume({ itemId: ticket.id, purpose }));
        } finally {
          recheck();
        }
      }),
    confirmLaunch: (entry, plan, choice) => {
      if (choice === 'no') {
        setOpen(null);
        sagelight.launches.discard(plan.token).catch(() => {});
      } else if (choice === 'yes') {
        void run(entry, () => launched(sagelight.launches.launch(plan.token)));
      } else if (typeof choice === 'object') {
        void run(entry, () => launched(sagelight.launches.createProject({ token: plan.token, name: choice.create })));
      } else {
        void run(entry, () => launched(sagelight.launches.launchElsewhere(plan.token)));
      }
    },
    pullRequest: (entry, action, pr) => {
      const target = pr ?? entry.item;
      void run(
        entry,
        async () => {
          const itemId = target.id;
          if (action.type === 'close') {
            const { comment } = action;
            await sagelight.pullRequests.close(comment === undefined ? { itemId } : { itemId, comment });
            return comment === undefined
              ? `Closed ${target.externalId} without merging.`
              : `Closed ${target.externalId} with your comment.`;
          }
          await sagelight.pullRequests.merge({ itemId, method: action.method });
          return `Merged ${target.externalId}.`;
        },
        // The row's own PR leaves the list; a ticket stays where it is.
        pr ? undefined : neighbourOf(entry),
      );
    },
    markReady: (entry, pr) =>
      void run(entry, async () => {
        const { channel } = await sagelight.pullRequests.markReady({ itemId: pr.id });
        return `Marked ${pr.externalId} ready and copied a review request message. ${pasteIn(channel)}`;
      }),
    closeWontDo: (entry, comment) =>
      void run(
        entry,
        async () => {
          await sagelight.tickets.closeWontDo({ itemId: entry.item.id, comment });
          return null;
        },
        neighbourOf(entry),
      ),
    moveTicket: (entry, to, assignee) =>
      void run(entry, async () => {
        const assign = assignee === undefined ? {} : { assignee: assignee && { accountId: assignee.accountId } };
        await sagelight.tickets.moveTicket({ itemId: entry.item.id, to, ...assign });
        const moved = `Moved ${entry.item.externalId} to ${IDE_STATUS_LABEL[to]}`;
        if (assignee === undefined) return `${moved}.`;
        return assignee ? `${moved} and assigned it to ${assignee.displayName}.` : `${moved} and unassigned it.`;
      }),
    stepTicket: (entry, to) =>
      void run(entry, async () => {
        await sagelight.tickets.stepTicket({ itemId: entry.item.id, to });
        return `Moved ${entry.item.externalId} to ${STEP_LABEL[to]}.`;
      }),
    assignTicket: (entry, assignee) =>
      void run(entry, async () => {
        await sagelight.tickets.assignTicket({
          itemId: entry.item.id,
          assignee: assignee && { accountId: assignee.accountId },
        });
        const key = entry.item.externalId;
        return assignee ? `Assigned ${key} to ${assignee.displayName}.` : `Unassigned ${key}.`;
      }),
    sprintPeople: (entry) => sagelight.tickets.sprintPeople({ itemId: entry.item.id }),
    launchWith: (entry, purpose, app) => void planLaunch(entry, purpose, app),
    copyReviewRequest: (entry, pr) =>
      void run(entry, async () => {
        const { channel } = await sagelight.pullRequests.copyReviewRequest({ itemId: pr.id });
        return `Copied a review request for ${pr.externalId}. ${pasteIn(channel)}`;
      }),
    setPinned: (entry, pinned) =>
      void run(entry, async () => {
        await sagelight.intake.setPinned({ itemId: entry.item.id, pinned });
        return null;
      }),
    removeAdded: (entry) =>
      void run(
        entry,
        async () => {
          await sagelight.intake.removeAdded(entry.item.id);
          return null;
        },
        neighbourOf(entry),
      ),
    openLink: (entry) =>
      void run(entry, async () => {
        await sagelight.intake.openExternal(entry.item.id);
        return null;
      }),
    openReviewRequest: (entry) =>
      void run(entry, async () => {
        await sagelight.intake.openReviewRequest(entry.item.id);
        return null;
      }),
    refreshItem: (entry) => void refreshItem(entry),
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
    pin: onSelected((entry) => actions.setPinned(entry, !isPinned(entry))),
    merge: () => {
      const primary = selected && primaryOf(selected);
      if (selected && primary?.kind === 'merge') actions.primary(selected, primary);
    },
    start: () => {
      const primary = selected && primaryOf(selected);
      if (selected && primary) actions.primary(selected, primary);
    },
    open: onSelected(actions.openLink),
    refresh,
    ask: () => promptRef.current?.focus(),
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
        activeCount={snapshot.entries.filter((entry) => !isHidden(entry) && !slackHidden(entry, slack)).length}
        now={now}
        refreshError={refreshError}
        onRefresh={refresh}
        onRefreshSource={refreshSource}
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
          <ul
            aria-label={filters.hidden ? 'Hidden items' : 'Intake items'}
            // Only a leave that ends outside the list, near the window, clears the hovered row.
            onPointerLeave={(event) => {
              const { clientX: x, clientY: y } = event;
              if (!isInside(event.currentTarget, x, y) && !isStrayPointer(x, y)) setHoveredId(null);
            }}
          >
            {groups.map((group) => (
              <Group
                key={group.id}
                group={group}
                header={headers}
                onToggle={() => collapsed.toggle(group.id)}
                onHover={() => setHoveredId(null)}
              >
                {group.entries.map((entry, index) => {
                  const id = entry.item.id;
                  return (
                    <IntakeRow
                      key={id}
                      entry={entry}
                      selected={entry === selected}
                      hovered={hoveredId === id}
                      expanded={expanded.has(id)}
                      panel={open?.itemId === id ? open.panel : null}
                      busy={busyId === id}
                      notice={notice?.itemId === id ? notice : null}
                      now={now}
                      planning={planningId === id}
                      refreshing={refreshingIds.has(id)}
                      outline={sets.get(id) ?? null}
                      outlineEdge={setEdge(group.entries, index, sets)}
                      nesting={nesting.get(id) ?? null}
                      working={working(entry)}
                      steppedAway={steppedAway(entry, sessions)}
                      primary={primaryOf(entry)}
                      openPurposes={sessions[id] ?? NO_SESSIONS}
                      resume={resumeOf(entry)}
                      controls={rowControls}
                      jiraSite={jiraSite}
                      actions={actions}
                    />
                  );
                })}
              </Group>
            ))}
          </ul>
        )}
      </div>
      <PromptBar inputRef={promptRef} />
      <KeyHints />
    </div>
  );
}

interface GroupProps {
  group: ShownGroup;
  header: boolean;
  onToggle: () => void;
  /** The pointer is over the header, so no row is. */
  onHover: () => void;
  children: ReactNode;
}

/**
 * A group's rows, under a header that says why they sit here. Clicking anywhere on the header collapses or expands
 * the group; its button carries the state for the keyboard and screen readers. The rows stay items of the one list.
 */
function Group({ group, header, onToggle, onHover, children }: GroupProps) {
  const { label, hint } = GROUP_PRESENTATION[group.id];
  return (
    <>
      {header && (
        <li
          role="presentation"
          onClick={onToggle}
          onPointerEnter={onHover}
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
