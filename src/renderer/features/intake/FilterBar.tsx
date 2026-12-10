import { ITEM_KINDS, SLACK_SHOWN } from '@shared/domain';
import { Segmented } from '../../ui/Segmented';
import { ToggleChip } from '../../ui/ToggleChip';
import { AddReference } from './AddReference';
import { HORIZON_LABEL, KIND_PRESENTATION } from './presentation';
import type { IntakeFilters } from './selectors';

const KIND_OPTIONS = [
  { value: 'all', label: 'All' },
  ...ITEM_KINDS.filter((kind) => SLACK_SHOWN || kind !== 'slack').map((kind) => ({
    value: kind,
    label: KIND_PRESENTATION[kind].plural,
  })),
] as const;

const HORIZON_OPTIONS = [
  { value: 'all', label: 'Any horizon' },
  { value: 'short', label: HORIZON_LABEL.short },
  { value: 'long', label: HORIZON_LABEL.long },
] as const;

interface FilterBarProps {
  filters: IntakeFilters;
  hiddenCount: number;
  onChange: (filters: IntakeFilters) => void;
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
      <AddReference />
      <ToggleChip
        pressed={filters.hidden}
        icon="eye-off"
        count={hiddenCount}
        title="Parked and snoozed items"
        onToggle={() => onChange({ ...filters, hidden: !filters.hidden })}
        className="ml-auto"
      >
        Hidden
      </ToggleChip>
    </div>
  );
}
