import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

interface ToggleChipProps {
  pressed: boolean;
  icon: IconName;
  /** How many items the chip covers; shown after the label. */
  count: number;
  title: string;
  onToggle: () => void;
  className?: string;
  children: ReactNode;
}

/** An on/off filter chip: icon, label and count, lit while pressed. */
export function ToggleChip({ pressed, icon, count, title, onToggle, className = '', children }: ToggleChipProps) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      title={title}
      onClick={onToggle}
      className={`flex h-6 items-center gap-1.5 rounded px-2 text-micro ring-1 ring-inset transition-colors ${
        pressed
          ? 'bg-accent-900 text-accent-200 ring-accent-600/60'
          : 'text-fg-muted ring-line-soft hover:bg-hover hover:text-fg'
      } ${className}`}
    >
      <Icon name={icon} size={12} />
      {children}
      <span className="text-fg-faint tabular-nums">{count}</span>
    </button>
  );
}
