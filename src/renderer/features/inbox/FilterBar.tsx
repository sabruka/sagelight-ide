import { ITEM_KINDS } from '@shared/domain';
import { Icon } from '../../ui/Icon';
import { Segmented } from '../../ui/Segmented';
import { HORIZON_LABEL, KIND_PRESENTATION } from './presentation';
import type { InboxFilters } from './selectors';

const KIND_OPTIONS = [
  { value: 'all', label: 'All' },
  ...ITEM_KINDS.map((kind) => ({ value: kind, label: KIND_PRESENTATION[kind].plural })),
] as const;

const HORIZON_OPTIONS = [
  { value: 'all', label: 'Any horizon' },
  { value: 'short', label: HORIZON_LABEL.short },
  { value: 'long', label: HORIZON_LABEL.long },
] as const;

interface FilterBarProps {
  filters: InboxFilters;
  hiddenCount: number;
  onChange: (filters: InboxFilters) => void;
}

export function FilterBar({ filters, hiddenCount, onChange }: FilterBarProps) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-3 border-b border-line-soft px-4">
      <Segmented
        label="Kind"
        value={filters.kind}
        options={KIND_OPTIONS}
        onChange={(kind) => onChange({ ...filters, kind })}
      />
      <Segmented
        label="Horizon"
        value={filters.horizon}
        options={HORIZON_OPTIONS}
        onChange={(horizon) => onChange({ ...filters, horizon })}
      />
      <button
        type="button"
        aria-pressed={filters.hidden}
        title="Parked and snoozed items"
        onClick={() => onChange({ ...filters, hidden: !filters.hidden })}
        className={`ml-auto flex h-6 items-center gap-1.5 rounded px-2 text-micro ring-1 ring-inset transition-colors ${
          filters.hidden
            ? 'bg-accent-900 text-accent-200 ring-accent-600/60'
            : 'text-fg-muted ring-line-soft hover:bg-hover hover:text-fg'
        }`}
      >
        <Icon name="eye-off" size={12} />
        Hidden
        <span className="text-fg-faint tabular-nums">{hiddenCount}</span>
      </button>
    </div>
  );
}
