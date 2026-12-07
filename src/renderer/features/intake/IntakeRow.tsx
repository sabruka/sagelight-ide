import { useEffect, useRef } from 'react';
import type { BumpDirection, HandoffKind, IntakeEntry, ItemId } from '@shared/domain';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { InlineError } from '../../ui/InlineError';
import { formatRelative } from '../../ui/time';
import { sessionControls } from './item-sessions';
import { titleWithShortcut } from './keymap';
import { offersMerge, type PullRequestAction } from './merge';
import { approversLabel, isReadyToPickUp, metadataHighlights, readApprovers } from './metadata';
import { describeHidden, DIRECTION_PRESENTATION, HORIZON_LABEL, KIND_PRESENTATION } from './presentation';
import {
  BUMP_HINTS,
  HandoffMenu,
  MergeMenu,
  PARK_HINTS,
  PullRequestConfirm,
  ReasonInput,
  SnoozeMenu,
} from './RowPanels';
import { isHidden } from './selectors';

/** What can be open on a row. One at a time, so two panels never fight over focus. */
export type RowPanel =
  | { kind: 'bump'; direction: BumpDirection }
  | { kind: 'park' }
  | { kind: 'snooze' }
  | { kind: 'handoff' }
  | { kind: 'merge' }
  | { kind: 'pr-confirm'; action: PullRequestAction };

export interface RowNotice {
  itemId: ItemId;
  tone: 'error' | 'info';
  text: string;
}

/** Everything a row can ask Intake to do. */
export interface RowActions {
  select: (id: ItemId) => void;
  toggleDetails: (id: ItemId) => void;
  openPanel: (id: ItemId, panel: RowPanel) => void;
  closePanel: () => void;
  bump: (entry: IntakeEntry, direction: BumpDirection, reason: string, toEdge: boolean) => void;
  park: (entry: IntakeEntry, reason: string | null) => void;
  snooze: (entry: IntakeEntry, until: Date) => void;
  restore: (entry: IntakeEntry) => void;
  start: (entry: IntakeEntry) => void;
  handoff: (entry: IntakeEntry, kind: HandoffKind) => void;
  /** Merges or closes a PR, once the owner has confirmed. */
  pullRequest: (entry: IntakeEntry, action: PullRequestAction) => void;
  openLink: (entry: IntakeEntry) => void;
  dismissNotice: () => void;
}

interface IntakeRowProps {
  entry: IntakeEntry;
  selected: boolean;
  expanded: boolean;
  panel: RowPanel | null;
  busy: boolean;
  notice: RowNotice | null;
  now: Date;
  /** `settings.sessionsEnabled`: whether Start and Hand off show. */
  sessionsEnabled: boolean;
  actions: RowActions;
}

export function IntakeRow({
  entry,
  selected,
  expanded,
  panel,
  busy,
  notice,
  now,
  sessionsEnabled,
  actions,
}: IntakeRowProps) {
  const { item, ranking, visibility, changedSincePark } = entry;
  const sessions = sessionControls(item, sessionsEnabled);
  const kind = KIND_PRESENTATION[item.kind];
  const hidden = isHidden(entry);
  const highlights = metadataHighlights(item.metadata, now);
  const approvers = readApprovers(item.metadata);
  const ref = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const toggle = (next: RowPanel) =>
    panel?.kind === next.kind ? actions.closePanel() : actions.openPanel(item.id, next);

  return (
    <li
      ref={ref}
      aria-current={selected || undefined}
      aria-label={item.title}
      onClick={() => actions.select(item.id)}
      className={`group relative border-b border-line-soft px-3 pt-1.5 ${selected ? 'bg-raised' : 'hover:bg-panel'}`}
    >
      {selected && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-accent-400" />}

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
          {item.title}
        </button>
        {kind.showsId && <span className="shrink-0 font-mono text-micro text-fg-faint">{item.externalId}</span>}
        <div className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
          {changedSincePark && (
            <Badge tone="info" title="Changed at its source since you parked it">
              changed
            </Badge>
          )}
          {isReadyToPickUp(item.metadata) && <Badge tone="good">Ready to pick up</Badge>}
          {highlights.map((highlight) =>
            highlight.tone === 'neutral' ? (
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
          <span className="w-8 text-right text-micro text-fg-faint">{HORIZON_LABEL[ranking.horizon]}</span>
        </div>
      </div>

      <div className="flex h-7 items-center gap-2 pl-7">
        <span className={`min-w-0 flex-1 truncate text-meta ${hidden ? 'text-fg-faint italic' : 'text-fg-muted'}`}>
          {describeHidden(visibility, now) ?? ranking.rationale}
        </span>
        <div
          className={`shrink-0 items-center gap-0.5 ${selected || panel ? 'flex' : 'hidden group-hover:flex'}`}
          onClick={(event) => event.stopPropagation()}
        >
          {hidden ? (
            <Button icon="undo" disabled={busy} onClick={() => actions.restore(entry)}>
              Restore
            </Button>
          ) : (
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
              <Button
                variant="ghost"
                icon="pause"
                aria-label="Park"
                title={`${titleWithShortcut('park')}: hide until it changes`}
                disabled={busy}
                onClick={() => toggle({ kind: 'park' })}
              />
              <SnoozeMenu
                open={panel?.kind === 'snooze'}
                disabled={busy}
                now={now}
                onToggle={() => toggle({ kind: 'snooze' })}
                onClose={actions.closePanel}
                onSnooze={(until) => actions.snooze(entry, until)}
              />
              {sessions.handoffs.length > 0 && (
                <HandoffMenu
                  item={item}
                  open={panel?.kind === 'handoff'}
                  disabled={busy}
                  onToggle={() => toggle({ kind: 'handoff' })}
                  onClose={actions.closePanel}
                  onHandoff={(kind) => actions.handoff(entry, kind)}
                />
              )}
              {offersMerge(item) && (
                <MergeMenu
                  item={item}
                  open={panel?.kind === 'merge'}
                  disabled={busy}
                  onToggle={() => toggle({ kind: 'merge' })}
                  onClose={actions.closePanel}
                  onPick={(action) => actions.openPanel(item.id, { kind: 'pr-confirm', action })}
                />
              )}
            </>
          )}
          {sessions.start && (
            <Button
              icon="play"
              title={`${titleWithShortcut('start')}: pick up ${item.externalId}`}
              disabled={busy}
              onClick={() => actions.start(entry)}
              className="ml-1"
            >
              Start
            </Button>
          )}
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

      {panel?.kind === 'pr-confirm' && (
        <PullRequestConfirm
          item={item}
          action={panel.action}
          busy={busy}
          onConfirm={() => actions.pullRequest(entry, panel.action)}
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

function Details({ entry, now }: { entry: IntakeEntry; now: Date }) {
  const { item, ranking, feedback } = entry;
  const approvers = readApprovers(item.metadata);
  return (
    <div className="mb-2 ml-7 grid gap-3 rounded-md bg-canvas/70 p-3 ring-1 ring-line-soft">
      <p className="selectable max-w-3xl text-meta leading-relaxed text-fg">{item.summary || 'No summary.'}</p>
      {approvers.length > 0 && (
        <p className="flex items-center gap-1.5 text-meta text-fg">
          <Icon name="check" size={12} className="text-good" />
          Approved by {approvers.join(', ')}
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
