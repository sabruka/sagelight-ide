import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { HandoffKind, InboxItem } from '@shared/domain';
import { Button } from '../../ui/Button';
import { Icon, type IconName } from '../../ui/Icon';
import { Kbd } from '../../ui/Kbd';
import { Menu } from '../../ui/Menu';
import { Popover } from '../../ui/Popover';
import { formatWhen } from '../../ui/time';
import { availableHandoffs, HANDOFFS } from './handoffs';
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
      <Icon name={icon} size={13} className="text-sage-300" />
      <input
        autoFocus
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => reason.trim() === '' && onCancel()}
        aria-label={label}
        aria-invalid={tried && missing}
        placeholder={placeholder}
        className="h-6 min-w-0 flex-1 rounded bg-canvas px-2 text-meta text-fg-strong ring-1 ring-line outline-none placeholder:text-fg-faint focus:ring-sage-500 aria-invalid:ring-rose-400/60"
      />
      {tried && missing ? (
        <span className="text-micro text-rose-300">A reason is required</span>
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
            className="h-6 flex-1 rounded bg-canvas px-1.5 text-meta text-fg ring-1 ring-line outline-none focus:ring-sage-500"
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
  item: InboxItem;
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
          title="Give it to a Claude session that works on its own"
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
