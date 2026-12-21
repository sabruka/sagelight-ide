import type { FlowStep, MoveTarget } from '@shared/statuses';
import type { Nesting, SetEdge } from './related';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  SprintPerson,
  BumpDirection,
  IntakeEntry,
  IntakeItem,
  ItemId,
  LaunchPlan,
  LaunchPurpose,
  RowControls,
  TerminalApp,
} from '@shared/domain';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { HoverCard } from '../../ui/HoverCard';
import { Icon } from '../../ui/Icon';
import { InlineError } from '../../ui/InlineError';
import { formatRelative } from '../../ui/time';
import { isPinned, PINNED_CERTAINTY } from './focus';
import {
  moreActions,
  primaryPresentation,
  type MoreAction,
  type ParentResume,
  type PrimaryAction,
} from './item-launch';
import { titleWithShortcut } from './keymap';
import { unansweredComments, type PullRequestAction } from './merge';
import { approversLabel, isReadyToPickUp, metadataHighlights, readApprovers, readUnanswered } from './metadata';
import { describeHidden, DIRECTION_PRESENTATION, HORIZON_LABEL, KIND_PRESENTATION, rowTitle } from './presentation';
import {
  BUMP_HINTS,
  LaunchConfirm,
  MoreMenu,
  PARK_HINTS,
  PullRequestConfirm,
  ReadyConfirm,
  WontDoConfirm,
  AssignPicker,
  ReasonInput,
  SnoozeMenu,
  type LaunchChoice,
} from './RowPanels';
import { isHidden } from './selectors';

/** What can be open on a row. One at a time, so two panels never fight over focus. */
export type RowPanel =
  | { kind: 'bump'; direction: BumpDirection }
  | { kind: 'park' }
  | { kind: 'snooze' }
  /** The + menu next to the primary. */
  | { kind: 'more' }
  /** `pr` is the ticket's linked PR when Merge PR on a ticket row asked; else the row's own PR. */
  | { kind: 'pr-confirm'; action: PullRequestAction; pr?: IntakeItem }
  /** Mark Ready for Review on the owner's draft. */
  | { kind: 'ready-confirm'; pr: IntakeItem }
  /** Close Ticket as Won't Do: asks for the comment first. */
  | { kind: 'wont-do' }
  /** Move to In QA and Assign: asks who, from the sprint board, first. */
  | { kind: 'assign' }
  /** Assign To…: asks who, from the sprint board, or Unassigned. */
  | { kind: 'assign-to' }
  /** Start or QA found a folder: the owner confirms it before Claude opens. */
  | { kind: 'launch'; plan: LaunchPlan };

export interface RowNotice {
  itemId: ItemId;
  tone: 'error' | 'info';
  text: string;
}

/** Everything a row can ask Intake to do. */
export interface RowActions {
  select: (id: ItemId) => void;
  /** The pointer is over this row. */
  hover: (id: ItemId) => void;
  toggleDetails: (id: ItemId) => void;
  openPanel: (id: ItemId, panel: RowPanel) => void;
  /** Forgets an item the owner added through the prompt bar. */
  removeAdded: (entry: IntakeEntry) => void;
  /** Pins the row to Pinned, or unpins it. */
  setPinned: (entry: IntakeEntry, pinned: boolean) => void;
  closePanel: () => void;
  bump: (entry: IntakeEntry, direction: BumpDirection, reason: string, toEdge: boolean) => void;
  park: (entry: IntakeEntry, reason: string | null) => void;
  snooze: (entry: IntakeEntry, until: Date) => void;
  restore: (entry: IntakeEntry) => void;
  /** Runs the row's primary action. */
  primary: (entry: IntakeEntry, action: PrimaryAction) => void;
  /** A nested PR's Resume: switches to the Claude session open on its parent ticket. */
  resumeParent: (entry: IntakeEntry, resume: ParentResume) => void;
  /** The owner's answer to "Open Claude in …?". */
  confirmLaunch: (entry: IntakeEntry, plan: LaunchPlan, choice: LaunchChoice) => void;
  /** Merges or closes the row's PR, or the ticket's linked `pr`, once the owner has confirmed. */
  pullRequest: (entry: IntakeEntry, action: PullRequestAction, pr?: IntakeItem) => void;
  /** Marks the owner's draft ready and copies a review request message, once the owner has confirmed. */
  markReady: (entry: IntakeEntry, pr: IntakeItem) => void;
  /** Posts the owner's comment on the ticket, then closes it as Won't Do. */
  closeWontDo: (entry: IntakeEntry, comment: string) => void;
  /**
   * Moves the ticket one step: In Progress to In Review, or In Review to In QA, assigned to `assignee` when given, or
   * to nobody when null.
   */
  moveTicket: (entry: IntakeEntry, to: MoveTarget, assignee?: SprintPerson | null) => void;
  /** A step along the flow, forward or back, through the Jira API only. */
  stepTicket: (entry: IntakeEntry, to: FlowStep) => void;
  /** Assign To…: hands the ticket to `assignee`, or to nobody when null, without moving it. */
  assignTicket: (entry: IntakeEntry, assignee: SprintPerson | null) => void;
  /** Who is on the ticket's sprint board, for Move to In QA and Assign, and Assign To…. */
  sprintPeople: (entry: IntakeEntry) => Promise<SprintPerson[]>;
  /** Copy Review Request Message: copies the PR title linked to the PR, to paste in Slack. */
  copyReviewRequest: (entry: IntakeEntry, pr: IntakeItem) => void;
  /** Start or QA in the named worker app instead of the one in Settings. */
  launchWith: (entry: IntakeEntry, purpose: LaunchPurpose, app: TerminalApp) => void;
  openLink: (entry: IntakeEntry) => void;
  /** Opens the Slack message that asked for the PR's review. */
  openReviewRequest: (entry: IntakeEntry) => void;
  /** Reads this one item again at its source, without refreshing the rest. */
  refreshItem: (entry: IntakeEntry) => void;
  dismissNotice: () => void;
}

interface IntakeRowProps {
  entry: IntakeEntry;
  selected: boolean;
  /** The pointer is over the row, or was last: its actions show as if selected. */
  hovered: boolean;
  expanded: boolean;
  panel: RowPanel | null;
  busy: boolean;
  notice: RowNotice | null;
  now: Date;
  /** Start or QA is finding the folder for this row. */
  planning: boolean;
  /** The row's item is being read again at its source. */
  refreshing: boolean;
  /** The related set it belongs to (a ticket and the PRs naming its key), or null. */
  outline: number | null;
  /** Where the row sits among its set's neighbouring rows, so one outline wraps them all. */
  outlineEdge: SetEdge | null;
  /** A PR nested under its ticket, or one naming several tickets that cannot nest; null for every other row. */
  nesting: Nesting | null;
  /** The owner is actively working on it (focus.ts `workingOn`): a green light left of the rank. */
  working: boolean;
  /** The owner worked on it, but it is no longer theirs (focus.ts `steppedAway`): a yellow light in the same place. */
  steppedAway: boolean;
  /** Merge, Mark Ready for Review, Resume, QA or Start; null when the row has none. */
  primary: PrimaryAction | null;
  /** What the Claude sessions open on the item were started for: the + offers Resume Review over Review. */
  openPurposes: readonly LaunchPurpose[];
  /** A PR nested under a ticket whose primary is Resume: that Resume, shown left of the PR's own primary. */
  resume: ParentResume | null;
  /** Settings → Intake row buttons: which of Bump, Park, Pin and Snooze show. Their shortcuts work either way. */
  controls: RowControls;
  /** The Jira site the API is set up for, or null: without it the + shows the flow steps greyed out. */
  jiraSite: string | null;
  actions: RowActions;
}

export function IntakeRow(props: IntakeRowProps) {
  const {
    entry,
    selected,
    hovered,
    expanded,
    panel,
    busy,
    notice,
    now,
    planning,
    refreshing,
    outline,
    outlineEdge,
    nesting,
    working,
    steppedAway,
    primary,
    openPurposes,
    resume,
    controls,
    jiraSite,
    actions,
  } = props;
  const { item, ranking, visibility, changedSincePark } = entry;
  const kind = KIND_PRESENTATION[item.kind];
  const hidden = isHidden(entry);
  const pinned = isPinned(entry);
  const nested = nesting !== null && 'parent' in nesting;
  const unnestable = nesting !== null && 'tickets' in nesting ? nesting.tickets : null;
  const highlights = metadataHighlights(item.metadata, now, { workedOn: entry.workedOn === true });
  const approvers = readApprovers(item.metadata);
  const waiting = readUnanswered(item.metadata);
  const ref = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const toggle = (next: RowPanel) =>
    panel?.kind === next.kind ? actions.closePanel() : actions.openPanel(item.id, next);
  // A + action that runs at once closes the menu and spins the + until it is done; a launch spins the primary instead
  // ("Finding the repo…"). One that asks first opens its panel under the row in the menu's place. Picking an action
  // and its start make the row busy in the same render, so a row no longer busy is done with it.
  const [moreRunning, setMoreRunning] = useState(false);
  if (moreRunning && !busy) setMoreRunning(false);

  const pickMore = (action: MoreAction) => {
    const next = panelOf(action);
    if (next) return actions.openPanel(item.id, next);
    actions.closePanel();
    setMoreRunning(true);
    if (action.type === 'remove') actions.removeAdded(entry);
    else if (action.type === 'resume') actions.primary(entry, { kind: 'resume', purpose: action.purpose });
    else if (action.type === 'copy-review-request') actions.copyReviewRequest(entry, item);
    else if (action.type === 'move-ticket') actions.moveTicket(entry, action.to);
    else if (action.type === 'step-ticket') actions.stepTicket(entry, action.to);
    else if (action.type === 'launch-with') actions.launchWith(entry, action.purpose, action.app);
  };

  return (
    <li
      ref={ref}
      aria-current={selected || undefined}
      aria-label={item.title}
      data-set={outline ?? undefined}
      data-set-color={outline === null ? undefined : outline % SET_COLORS}
      data-set-edge={outlineEdge ?? undefined}
      data-nested={nested || undefined}
      onClick={() => actions.select(item.id)}
      // Pointer state, not CSS :hover, which stray mouse events far outside the window clear (IntakeView, `stray`).
      onPointerEnter={() => actions.hover(item.id)}
      onPointerMove={() => actions.hover(item.id)}
      className={`relative border-b border-line-soft pt-1.5 pr-3 ${nested ? 'pl-9' : 'pl-3'} ${selected ? 'bg-raised' : hovered ? 'bg-panel' : ''}`}
    >
      {nested && (
        <span
          aria-hidden="true"
          className="absolute top-0 left-5 h-3.5 w-2.5 rounded-bl border-b border-l border-fg-faint/50"
        />
      )}
      {selected && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-accent-400" />}
      {working && (
        <span
          role="img"
          aria-label="You're working on this"
          title="You're working on this"
          className="absolute top-3 left-1 size-2 rounded-full bg-good shadow-[0_0_6px_var(--color-good)]"
        />
      )}
      {!working && steppedAway && (
        <span
          role="img"
          aria-label="You worked on this; it's no longer yours"
          title="You worked on this; it's no longer yours"
          className="absolute top-3 left-1 size-2 rounded-full bg-warn shadow-[0_0_6px_var(--color-warn)]"
        />
      )}

      <div className="flex h-5 items-center gap-2">
        <span className="w-5 shrink-0 text-right text-micro text-fg-faint tabular-nums">
          {hidden ? '–' : ranking.rank}
        </span>
        <Badge className={`w-[52px] justify-center ${kind.accent}`}>
          <Icon name={kind.icon} size={10} />
          {kind.label}
        </Badge>
        <button
          type="button"
          aria-expanded={expanded}
          title={expanded ? 'Hide details (Space)' : 'Show details (Space)'}
          onClick={() => actions.toggleDetails(item.id)}
          className={`min-w-0 truncate text-left ${hidden ? 'text-fg-muted' : 'text-fg-strong'} hover:underline hover:decoration-fg-faint`}
        >
          {rowTitle(item)}
        </button>
        {kind.showsId && <span className="shrink-0 font-mono text-micro text-fg-faint">{item.externalId}</span>}
        {unnestable && (
          <span
            role="img"
            aria-label={cannotNest(unnestable)}
            title={cannotNest(unnestable)}
            className="shrink-0 text-bad"
          >
            <Icon name="alert" size={12} />
          </span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
          {changedSincePark && (
            <Badge tone="info" title="Changed at its source since you parked it">
              changed
            </Badge>
          )}
          {entry.addedAt !== null && (
            <Badge tone="info" title={`You added it ${formatRelative(entry.addedAt, now)}`}>
              added
            </Badge>
          )}
          {isReadyToPickUp(item.metadata) && <Badge tone="good">Ready to pick up</Badge>}
          <CertaintyBadge item={item} />
          {highlights.map((highlight) =>
            highlight.opens === 'review-request' ? (
              <button
                key={highlight.key}
                type="button"
                title="Open the Slack message that asked for this review"
                className="cursor-pointer rounded outline-none hover:brightness-125 focus-visible:ring-1 focus-visible:ring-accent-500"
                onClick={(event) => {
                  event.stopPropagation();
                  actions.openReviewRequest(entry);
                }}
              >
                <Badge tone={highlight.tone}>{highlight.text}</Badge>
              </button>
            ) : highlight.tone === 'neutral' && !highlight.badge ? (
              <span key={highlight.key} className="text-micro whitespace-nowrap text-fg-muted">
                {highlight.text}
              </span>
            ) : (
              <Badge key={highlight.key} tone={highlight.tone}>
                {highlight.text}
              </Badge>
            ),
          )}
          {approvers.length > 0 && (
            <span
              title={`Approved by ${approvers.join(', ')}`}
              className="flex items-center gap-1 text-micro whitespace-nowrap text-fg-muted"
            >
              <Icon name="check" size={11} className="text-good" />
              {approversLabel(approvers)}
            </span>
          )}
          {waiting.count > 0 && (
            <Badge tone="warn" title={unansweredComments(item.metadata) ?? undefined}>
              {waiting.count} unanswered
            </Badge>
          )}
          <span className="w-8 text-right text-micro text-fg-faint">{HORIZON_LABEL[ranking.horizon]}</span>
        </div>
      </div>

      <div className="flex h-7 items-center gap-2 pl-7">
        <span className={`min-w-0 flex-1 truncate text-meta ${hidden ? 'text-fg-faint italic' : 'text-fg-muted'}`}>
          {describeHidden(visibility, now) ?? ranking.rationale}
        </span>
        <div
          className={`shrink-0 items-center gap-0.5 ${selected || hovered || panel || refreshing ? 'flex' : 'hidden'}`}
          onClick={(event) => event.stopPropagation()}
        >
          {hidden ? (
            <Button icon="undo" disabled={busy} onClick={() => actions.restore(entry)}>
              Restore
            </Button>
          ) : (
            <>
              {controls.bump && (
                <>
                  <Button
                    variant="ghost"
                    icon="arrow-up"
                    aria-label="Bump up"
                    title={titleWithShortcut('bump-up')}
                    disabled={busy}
                    onClick={() => toggle({ kind: 'bump', direction: 'up' })}
                  />
                  <Button
                    variant="ghost"
                    icon="arrow-down"
                    aria-label="Bump down"
                    title={titleWithShortcut('bump-down')}
                    disabled={busy}
                    onClick={() => toggle({ kind: 'bump', direction: 'down' })}
                  />
                </>
              )}
              {controls.park && (
                <Button
                  variant="ghost"
                  icon="pause"
                  aria-label="Park"
                  title={`${titleWithShortcut('park')}: hide until it changes`}
                  disabled={busy}
                  onClick={() => toggle({ kind: 'park' })}
                />
              )}
              {controls.pin && (
                <Button
                  variant="ghost"
                  icon="pin"
                  aria-label={pinned ? 'Unpin' : 'Pin'}
                  aria-pressed={pinned}
                  title={`${titleWithShortcut('pin')}: ${pinned ? 'take it out of Pinned' : 'keep it under Pinned'}`}
                  className={pinned ? 'text-accent-400' : ''}
                  disabled={busy}
                  onClick={() => actions.setPinned(entry, !pinned)}
                />
              )}
              {/* The s shortcut opens the menu from its button, so a hidden one shows while its menu is open. */}
              {(controls.snooze || panel?.kind === 'snooze') && (
                <SnoozeMenu
                  open={panel?.kind === 'snooze'}
                  disabled={busy}
                  now={now}
                  onToggle={() => toggle({ kind: 'snooze' })}
                  onClose={actions.closePanel}
                  onSnooze={(until) => actions.snooze(entry, until)}
                />
              )}
            </>
          )}
          {resume && (
            <Button
              aria-label={`Resume ${resume.ticket.externalId}`}
              title={`Switch to the Claude session open on ${resume.ticket.externalId}`}
              disabled={busy}
              onClick={() => actions.resumeParent(entry, resume)}
              className="ml-1"
            >
              Resume
              <Icon name="play" size={13} />
            </Button>
          )}
          {primary && (
            <PrimaryButton
              action={primary}
              item={item}
              planning={planning}
              busy={busy}
              onRun={() => actions.primary(entry, primary)}
              more={
                <MoreMenu
                  actions={moreActions(item, primary, entry.addedAt, jiraSite, openPurposes)}
                  open={panel?.kind === 'more'}
                  disabled={busy}
                  pending={moreRunning && !planning}
                  onToggle={() => toggle({ kind: 'more' })}
                  onClose={actions.closePanel}
                  onPick={(action) => pickMore(action)}
                />
              }
            />
          )}
          <Button
            variant="ghost"
            icon="refresh"
            aria-label="Refresh this item"
            title={refreshing ? 'Refreshing this item…' : 'Refresh this item only'}
            spinning={refreshing}
            disabled={refreshing}
            onClick={() => actions.refreshItem(entry)}
          />
          <Button
            variant="ghost"
            icon="external"
            aria-label="Open link"
            title={titleWithShortcut('open')}
            onClick={() => actions.openLink(entry)}
          />
        </div>
      </div>

      {panel?.kind === 'bump' && (
        <ReasonInput
          icon={DIRECTION_PRESENTATION[panel.direction].icon}
          label={`Why move it ${panel.direction}?`}
          placeholder={`Why move it ${panel.direction}? The prioritizer reads this on every refresh.`}
          required
          hints={BUMP_HINTS(panel.direction)}
          onSubmit={(reason, shift) => actions.bump(entry, panel.direction, reason, shift)}
          onCancel={actions.closePanel}
        />
      )}
      {panel?.kind === 'park' && (
        <ReasonInput
          icon="pause"
          label="Why park it?"
          placeholder="Waiting on what? (optional; a reason also counts as feedback)"
          required={false}
          hints={PARK_HINTS}
          onSubmit={(reason) => actions.park(entry, reason === '' ? null : reason)}
          onCancel={actions.closePanel}
        />
      )}

      {panel?.kind === 'launch' && (
        <LaunchConfirm
          plan={panel.plan}
          busy={busy}
          onChoose={(choice) => actions.confirmLaunch(entry, panel.plan, choice)}
        />
      )}

      {panel?.kind === 'pr-confirm' && (
        <PullRequestConfirm
          item={panel.pr ?? item}
          action={panel.action}
          busy={busy}
          onConfirm={(comment) =>
            actions.pullRequest(
              entry,
              comment === undefined || panel.action.type !== 'close' ? panel.action : { type: 'close', comment },
              panel.pr,
            )
          }
          onCancel={actions.closePanel}
        />
      )}

      {panel?.kind === 'assign' && (
        <AssignPicker
          ticket={item}
          mode="move"
          busy={busy}
          load={() => actions.sprintPeople(entry)}
          onPick={(person) => actions.moveTicket(entry, 'in-qa', person)}
          onCancel={actions.closePanel}
        />
      )}

      {panel?.kind === 'assign-to' && (
        <AssignPicker
          ticket={item}
          mode="assign"
          busy={busy}
          load={() => actions.sprintPeople(entry)}
          onPick={(person) => actions.assignTicket(entry, person)}
          onCancel={actions.closePanel}
        />
      )}

      {panel?.kind === 'wont-do' && (
        <WontDoConfirm
          ticket={item}
          busy={busy}
          onConfirm={(comment) => actions.closeWontDo(entry, comment)}
          onCancel={actions.closePanel}
        />
      )}

      {panel?.kind === 'ready-confirm' && (
        <ReadyConfirm
          pr={panel.pr}
          busy={busy}
          onConfirm={() => actions.markReady(entry, panel.pr)}
          onCancel={actions.closePanel}
        />
      )}

      {notice &&
        (notice.tone === 'error' ? (
          <div className="pb-2 pl-7">
            <InlineError title="That didn't work" message={notice.text} onDismiss={actions.dismissNotice} />
          </div>
        ) : (
          <div role="status" className="flex items-center gap-1.5 pb-1.5 pl-7 text-micro text-accent-300">
            <Icon name="check" size={12} />
            {notice.text}
          </div>
        ))}

      {expanded && <Details entry={entry} now={now} />}
    </li>
  );
}

/** Why a PR naming several tickets stays flat: "Names PLAT-1 and PLAT-2, so it can't nest under one ticket". */
const cannotNest = (keys: readonly string[]) =>
  `Names ${keys.slice(0, -1).join(', ')} and ${keys.at(-1)}, so it can't nest under one ticket`;

/** How many outline colours the themes define (`--set-0`…`--set-5`); sets past that reuse them. */
const SET_COLORS = 6;

/** The panel a + action asks in before it runs, or null when it runs at once. */
function panelOf(action: MoreAction): RowPanel | null {
  switch (action.type) {
    case 'close-wont-do':
      return { kind: 'wont-do' };
    case 'assign-ticket':
      return { kind: 'assign-to' };
    case 'move-ticket':
      return action.assign ? { kind: 'assign' } : null;
    case 'merge':
    case 'close':
      return { kind: 'pr-confirm', action };
    default:
      return null;
  }
}

const PURPOSE_HINT: Record<LaunchPurpose, string> = {
  'pick-up': 'open Claude on',
  qa: 'open Claude to QA',
  review: 'open Claude to review',
};

interface PrimaryButtonProps {
  action: PrimaryAction;
  item: IntakeItem;
  planning: boolean;
  busy: boolean;
  onRun: () => void;
  /** The + joined to its right. */
  more: ReactNode;
}

/** What the primary does, for its tooltip. */
function primaryHint(action: PrimaryAction, item: IntakeItem): string {
  const subject = item.kind === 'jira' ? item.externalId : 'this message';
  switch (action.kind) {
    case 'merge':
      return `merge ${action.pr.externalId}`;
    case 'merge-blocked':
      return action.reason;
    case 'mark-ready':
      return `mark ${action.pr.externalId} ready for review`;
    case 'resume':
      return `switch to the Claude session open on ${subject}`;
    case 'launch':
      return `${PURPOSE_HINT[action.purpose]} ${subject}`;
    case 'remove':
      return `it is finished: take ${subject} out of Intake`;
  }
}

/** The row's primary action, "Label ▷", with the + joined to its right. */
function PrimaryButton({ action, item, planning, busy, onRun, more }: PrimaryButtonProps) {
  const { label, icon } = primaryPresentation(action, item);
  const body = planning ? 'Finding the repo…' : label;
  return (
    <div role="group" aria-label="Primary action" className="ml-1 flex items-center">
      {action.kind === 'merge-blocked' ? (
        <HoverCard content={`Can't merge: ${action.reason}`}>
          <Button aria-disabled="true" className="cursor-default rounded-r-none opacity-40">
            {body}
            <Icon name={icon} size={13} />
          </Button>
        </HoverCard>
      ) : (
        <Button
          icon={planning ? 'refresh' : undefined}
          spinning={planning}
          title={`${titleWithShortcut('start')}: ${primaryHint(action, item)}`}
          disabled={busy}
          onClick={onRun}
          className="rounded-r-none"
        >
          {body}
          {!planning && <Icon name={icon} size={13} />}
        </Button>
      )}
      <div className="-ml-px flex">{more}</div>
    </div>
  );
}

function Details({ entry, now }: { entry: IntakeEntry; now: Date }) {
  const { item, ranking, feedback } = entry;
  const approvers = readApprovers(item.metadata);
  const waiting = unansweredComments(item.metadata);
  return (
    <div className="mb-2 ml-7 grid gap-3 rounded-md bg-canvas/70 p-3 ring-1 ring-line-soft">
      <p className="selectable max-w-3xl text-meta leading-relaxed text-fg">{item.summary || 'No summary.'}</p>
      {approvers.length > 0 && (
        <p className="flex items-center gap-1.5 text-meta text-fg">
          <Icon name="check" size={12} className="text-good" />
          Approved by {approvers.join(', ')}
        </p>
      )}
      {waiting && (
        <p className="flex items-center gap-1.5 text-meta text-fg">
          <Icon name="alert" size={12} className="text-warn" />
          {waiting}
        </p>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-micro text-fg-faint">
        <span>Updated {formatRelative(item.updatedAt, now)}</span>
        <span>Score {ranking.score}</span>
        <span className="selectable font-mono">{item.externalId}</span>
        {item.workspaceKey && <span className="font-mono">{item.workspaceKey}</span>}
      </div>
      <section aria-label="Feedback history">
        <h3 className="mb-1 font-display text-micro font-semibold tracking-wider text-fg-faint uppercase">
          Your feedback
        </h3>
        {feedback.length === 0 ? (
          <p className="text-meta text-fg-faint">None yet. Bump it with u or d and say why.</p>
        ) : (
          <ul className="grid gap-0.5">
            {feedback.map((entry) => (
              <li key={entry.id} className="flex items-center gap-2 text-meta">
                <Icon
                  name={DIRECTION_PRESENTATION[entry.direction].icon}
                  size={12}
                  className={DIRECTION_PRESENTATION[entry.direction].className}
                />
                <span className="text-fg">{entry.reason}</span>
                <span className="text-micro text-fg-faint">{formatRelative(entry.createdAt, now)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** A Slack row's certainty that it needs the owner, "95%", with the scout's reason on hover. */
function CertaintyBadge({ item }: { item: IntakeItem }) {
  const { certainty, certaintyReason } = item.metadata;
  if (item.kind !== 'slack' || typeof certainty !== 'number') return null;
  return (
    <HoverCard
      content={typeof certaintyReason === 'string' && certaintyReason !== '' ? certaintyReason : 'No reason given.'}
      align="end"
    >
      <span
        tabIndex={0}
        aria-label={`${certainty}% sure this needs you`}
        className="rounded outline-none focus-visible:ring-1 focus-visible:ring-accent-500"
      >
        <Badge tone={certainty >= PINNED_CERTAINTY ? 'good' : 'neutral'}>{certainty}%</Badge>
      </span>
    </HoverCard>
  );
}
