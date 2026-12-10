import type { KeyboardEvent } from 'react';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';

interface ConfirmProps {
  /** The group's name: "Confirm delete". */
  label: string;
  question: string;
  confirmLabel?: string;
  variant?: 'primary' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** The second step of a change, in place: the question, Confirm and Cancel. Enter confirms, Escape cancels. */
export function Confirm({
  label,
  question,
  confirmLabel = 'Confirm',
  variant = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  };
  return (
    <div role="group" aria-label={label} onKeyDown={onKeyDown} className="flex flex-wrap items-center gap-2 py-1">
      <Icon name="alert" size={13} className={variant === 'danger' ? 'text-bad' : 'text-accent-300'} />
      <span className="min-w-0 text-meta text-fg-strong">{question}</span>
      <Button variant={variant} autoFocus icon={busy ? 'refresh' : 'check'} spinning={busy} onClick={onConfirm}>
        {confirmLabel}
      </Button>
      <Button disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}
