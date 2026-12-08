import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { HandoffKind, IntakeItem, LaunchPlan } from '@shared/domain';
import { Button } from '../../ui/Button';
import { Icon, type IconName } from '../../ui/Icon';
import { Kbd } from '../../ui/Kbd';
import { Menu, type MenuItem } from '../../ui/Menu';
import { Popover } from '../../ui/Popover';
import { formatWhen } from '../../ui/time';
import { availableHandoffs, HANDOFFS, TERMINAL_APP_LABEL } from './item-launch';
import { titleWithShortcut } from './keymap';
import {
  confirmQuestion,
  MERGE_METHOD_PRESENTATION,
  mergeAvailability,
  offersClose,
  type PullRequestAction,
} from './merge';
import { SNOOZE_PRESETS, snoozeUntilDate } from './snooze';

interface ReasonInputProps {
  icon: IconName;
  label: string;
  placeholder: string;
  required: boolean;
  hints: ReactNode;
  /** `shift` is true when the owner held Shift on Enter. */
  onSubmit: (reason: string, shift: boolean) => void;
  onCancel: () => void;
}

/** One-line reason field under a row. Enter submits, Shift+Enter submits with Shift, Escape cancels. */
export function ReasonInput({ icon, label, placeholder, required, hints, onSubmit, onCancel }: ReasonInputProps) {
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const missing = required && reason.trim() === '';

  const submit = (shift: boolean) => {
    setTried(true);
    if (!missing) onSubmit(reason.trim(), shift);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      submit(event.shiftKey);
    }
  };

  return (
    <div className="flex items-center gap-2 pt-1 pb-1.5 pl-7" onClick={(event) => event.stopPropagation()}>
      <Icon name={icon} size={13} className="text-accent-300" />
      <input
        autoFocus
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => reason.trim() === '' && onCancel()}
        aria-label={label}
        aria-invalid={tried && missing}
        placeholder={placeholder}
        className="h-6 min-w-0 flex-1 rounded bg-canvas px-2 text-meta text-fg-strong ring-1 ring-line outline-none placeholder:text-fg-faint focus:ring-accent-500 aria-invalid:ring-bad/60"
      />
      {tried && missing ? (
        <span className="text-micro text-bad">A reason is required</span>
      ) : (
        <span className="flex shrink-0 items-center gap-1.5 text-micro text-fg-faint">{hints}</span>
      )}
    </div>
  );
}

export const BUMP_HINTS = (direction: 'up' | 'down') => (
  <>
    <Kbd>↵</Kbd> one place <Kbd>⇧↵</Kbd> to the {direction === 'up' ? 'top' : 'bottom'} <Kbd>Esc</Kbd>
  </>
);

export const PARK_HINTS = (
  <>
    <Kbd>↵</Kbd> park <Kbd>Esc</Kbd>
  </>
);

/** `YYYY-MM-DD` for a local date, as `<input type="date">` wants it. */
const dayValue = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

interface SnoozeMenuProps {
  open: boolean;
  disabled: boolean;
  now: Date;
  onToggle: () => void;
  onClose: () => void;
  onSnooze: (until: Date) => void;
}

export function SnoozeMenu({ open, disabled, now, onToggle, onClose, onSnooze }: SnoozeMenuProps) {
  const [day, setDay] = useState('');
  const picked = snoozeUntilDate(day, now);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (picked) onSnooze(picked);
  };

  return (
    <Popover
      open={open}
      onClose={onClose}
      anchor={
        <Button
          variant="ghost"
          icon="clock"
          aria-label="Snooze"
          title="Snooze (s)"
          aria-expanded={open}
          disabled={disabled}
          onClick={onToggle}
        />
      }
    >
      <Menu
        label="Snooze until"
        items={SNOOZE_PRESETS.map((preset) => ({
          id: preset.id,
          label: preset.label,
          hint: formatWhen(preset.until(now), now),
          icon: 'clock',
          onSelect: () => onSnooze(preset.until(new Date())),
        }))}
      >
        <form onSubmit={submit} className="mt-1 flex items-center gap-1.5 border-t border-line-soft px-1 pt-1.5 pb-0.5">
          <input
            type="date"
            aria-label="Snooze until a day"
            min={dayValue(tomorrow)}
            value={day}
            onChange={(event) => setDay(event.target.value)}
            className="h-6 flex-1 rounded bg-canvas px-1.5 text-meta text-fg ring-1 ring-line outline-none focus:ring-accent-500"
          />
          <Button type="submit" disabled={!picked} title="Snooze until 9:00 AM that day">
            Snooze
          </Button>
        </form>
      </Menu>
    </Popover>
  );
}

interface HandoffMenuProps {
  item: IntakeItem;
  open: boolean;
  disabled: boolean;
  onToggle: () => void;
  onClose: () => void;
  onHandoff: (kind: HandoffKind) => void;
}

export function HandoffMenu({ item, open, disabled, onToggle, onClose, onHandoff }: HandoffMenuProps) {
  return (
    <Popover
      open={open}
      onClose={onClose}
      anchor={
        <Button
          variant="ghost"
          icon="send"
          title="Open a Claude session that works on it for you"
          aria-expanded={open}
          disabled={disabled}
          onClick={onToggle}
        >
          Hand off
          <Icon name="chevron-down" size={11} />
        </Button>
      }
    >
      <Menu
        label="Hand off"
        items={availableHandoffs(item).map((kind) => ({
          id: kind,
          label: HANDOFFS[kind].label,
          hint: HANDOFFS[kind].hint,
          onSelect: () => onHandoff(kind),
        }))}
      />
    </Popover>
  );
}

interface MergeMenuProps {
  item: IntakeItem;
  open: boolean;
  disabled: boolean;
  onToggle: () => void;
  onClose: () => void;
  onPick: (action: PullRequestAction) => void;
}

/**
 * The repo's merge methods, or one disabled entry saying why GitHub would refuse; on the owner's own PRs, "Close
 * without merging" set apart at the bottom. Picking only asks to confirm.
 */
export function MergeMenu({ item, open, disabled, onToggle, onClose, onPick }: MergeMenuProps) {
  const availability = mergeAvailability(item);
  const merges: MenuItem[] =
    'blocked' in availability
      ? [{ id: 'blocked', label: availability.blocked, icon: 'alert', disabled: true, onSelect: () => {} }]
      : availability.methods.map((method) => ({
          id: method,
          label: MERGE_METHOD_PRESENTATION[method].label,
          hint: MERGE_METHOD_PRESENTATION[method].hint,
          onSelect: () => onPick({ type: 'merge', method }),
        }));
  const close: MenuItem = {
    id: 'close',
    label: 'Close without merging',
    hint: 'Keeps the branch; reopen it on GitHub',
    icon: 'x',
    danger: true,
    onSelect: () => onPick({ type: 'close' }),
  };
  const items = offersClose(item) ? [...merges, close] : merges;
  return (
    <Popover
      open={open}
      onClose={onClose}
      anchor={
        <Button
          variant="ghost"
          icon="merge"
          title={titleWithShortcut('merge')}
          aria-expanded={open}
          disabled={disabled}
          onClick={onToggle}
        >
          Merge
          <Icon name="chevron-down" size={11} />
        </Button>
      }
    >
      <Menu label="Merge" items={items} />
    </Popover>
  );
}

const CONFIRM_PRESENTATION: Record<
  PullRequestAction['type'],
  { label: string; busy: string; icon: IconName; variant: 'primary' | 'danger' }
> = {
  merge: { label: 'Confirm merge', busy: 'Merging…', icon: 'merge', variant: 'primary' },
  close: { label: 'Confirm close', busy: 'Closing…', icon: 'x', variant: 'danger' },
};

interface PullRequestConfirmProps {
  item: IntakeItem;
  action: PullRequestAction;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** The second step of a merge or close, under the row. Enter confirms, Escape cancels. */
export function PullRequestConfirm({ item, action, busy, onConfirm, onCancel }: PullRequestConfirmProps) {
  const { label, busy: busyLabel, icon, variant } = CONFIRM_PRESENTATION[action.type];
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    } else if (event.key === 'Enter' && event.repeat) {
      // The Enter that picked the method, held down, must not confirm too.
      event.preventDefault();
    }
  };

  return (
    <div
      role="group"
      aria-label={label}
      onKeyDown={onKeyDown}
      onClick={(event) => event.stopPropagation()}
      className="flex items-center gap-2 pt-1 pb-1.5 pl-7"
    >
      <Icon name={icon} size={13} className={variant === 'danger' ? 'text-bad' : 'text-accent-300'} />
      <span className="min-w-0 truncate text-meta text-fg-strong">{confirmQuestion(item, action)}</span>
      <Button variant={variant} autoFocus icon={busy ? 'refresh' : 'check'} spinning={busy} onClick={onConfirm}>
        {busy ? busyLabel : 'Confirm'}
      </Button>
      <Button disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

export type LaunchChoice = 'yes' | 'select-path' | 'no';

interface LaunchConfirmProps {
  plan: LaunchPlan;
  busy: boolean;
  onChoose: (choice: LaunchChoice) => void;
}

/**
 * The folder check after Start or a hand-off, under the row: "Open Claude in ~/git/web?" Yes opens it, Select Path
 * picks another folder and opens that, No drops it. Enter says yes, Escape says no.
 */
export function LaunchConfirm({ plan, busy, onChoose }: LaunchConfirmProps) {
  const app = TERMINAL_APP_LABEL[plan.app];
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onChoose('no');
    } else if (event.key === 'Enter' && event.repeat) {
      // The Enter that pressed Start, held down, must not say yes too.
      event.preventDefault();
    }
  };
  const question =
    plan.folderLabel === null ? `No repo found for ${plan.title}.` : `Open Claude in ${plan.folderLabel}?`;

  return (
    <div
      role="group"
      aria-label="Confirm the folder"
      onKeyDown={onKeyDown}
      onClick={(event) => event.stopPropagation()}
      className="grid gap-0.5 pt-1 pb-1.5 pl-7"
    >
      <div className="flex items-center gap-2">
        <Icon name="folder" size={13} className="shrink-0 text-accent-300" />
        <span className="selectable min-w-0 truncate text-meta text-fg-strong" title={plan.folder ?? undefined}>
          {question}
        </span>
        {plan.folder !== null && (
          <Button
            variant="primary"
            autoFocus
            icon={busy ? 'refresh' : 'check'}
            spinning={busy}
            title={`Open Claude there in ${app}`}
            onClick={() => onChoose('yes')}
          >
            {busy ? 'Opening…' : 'Yes'}
          </Button>
        )}
        <Button
          icon="folder"
          autoFocus={plan.folder === null}
          disabled={busy}
          title={`Pick a folder and open Claude there in ${app}`}
          onClick={() => onChoose('select-path')}
        >
          Select Path
        </Button>
        <Button disabled={busy} onClick={() => onChoose('no')}>
          No
        </Button>
      </div>
      <span className="pl-5 text-micro text-fg-faint">{plan.why}</span>
    </div>
  );
}
