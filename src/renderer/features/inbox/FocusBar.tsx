import { FOCUS_IDS, type FocusId, type InboxEntry } from '@shared/domain';
import { InlineError } from '../../ui/InlineError';
import { ToggleChip } from '../../ui/ToggleChip';
import { focusCount } from './focus';
import { FOCUS_PRESENTATION } from './presentation';
import type { SettingError } from './useListSetting';

interface FocusBarProps {
  focus: readonly FocusId[];
  /** The entries the filters let through; each chip counts the ones it would pull up. */
  entries: readonly InboxEntry[];
  /** A failure to load or save the inbox layout: the focus or the collapsed groups. */
  error: SettingError | null;
  onToggle: (focus: FocusId) => void;
  onDismissError: () => void;
}

/** The kinds of work the owner is focused on. Any number can be on; the inbox shows them first. */
export function FocusBar({ focus, entries, error, onToggle, onDismissError }: FocusBarProps) {
  return (
    <>
      <div
        role="group"
        aria-label="Focus"
        className="flex h-9 shrink-0 items-center gap-2 border-b border-line-soft px-4"
      >
        <span className="pr-1 font-display text-micro font-semibold tracking-wider text-fg-faint uppercase">Focus</span>
        {FOCUS_IDS.map((id) => {
          const { label, hint, icon } = FOCUS_PRESENTATION[id];
          return (
            <ToggleChip
              key={id}
              pressed={focus.includes(id)}
              icon={icon}
              count={focusCount(entries, id)}
              title={`${hint}. Shown first while on.`}
              onToggle={() => onToggle(id)}
            >
              {label}
            </ToggleChip>
          );
        })}
      </div>
      {error && (
        <div className="border-b border-line-soft px-4 py-2">
          <InlineError title={error.title} message={error.message} onDismiss={onDismissError} />
        </div>
      )}
    </>
  );
}
