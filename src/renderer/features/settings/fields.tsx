import { useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Icon } from '../../ui/Icon';
import { InlineError } from '../../ui/InlineError';
import { formatMinutes } from './cost';

interface SectionProps {
  title: string;
  /** Controls on the right of the title, such as "Check again". */
  actions?: ReactNode;
  error?: string | null;
  onDismissError?: () => void;
  /** Makes the title a button that folds the section away; `collapsed` says whether it is folded. */
  collapsible?: { collapsed: boolean; onToggle: () => void };
  children: ReactNode;
}

export function Section({ title, actions, error, onDismissError, collapsible, children }: SectionProps) {
  const heading = 'font-display text-micro font-semibold tracking-wider text-fg-faint uppercase';
  return (
    <section aria-label={title} className="grid gap-1">
      <div className="flex h-6 items-center justify-between">
        {collapsible ? (
          <h2>
            <button
              type="button"
              aria-expanded={!collapsible.collapsed}
              onClick={collapsible.onToggle}
              className={`flex items-center gap-1 hover:text-fg ${heading}`}
            >
              <Icon name={collapsible.collapsed ? 'chevron-right' : 'chevron-down'} size={12} />
              {title}
            </button>
          </h2>
        ) : (
          <h2 className={heading}>{title}</h2>
        )}
        {actions}
      </div>
      {error && (
        <InlineError title={`Couldn't save ${title.toLowerCase()}`} message={error} onDismiss={onDismissError} />
      )}
      {!collapsible?.collapsed && (
        <div data-panel className="rounded-md bg-panel px-4 ring-1 ring-line-soft">
          {children}
        </div>
      )}
    </section>
  );
}

interface FieldProps {
  label: string;
  description?: ReactNode;
  children: ReactNode;
}

/** One setting: what it is on the left, its control on the right. */
export function Field({ label, description, children }: FieldProps) {
  return (
    <div className="flex items-start gap-6 border-b border-line-soft py-2.5 last:border-b-0">
      <div className="w-56 shrink-0 pt-0.5">
        <div className="text-fg">{label}</div>
        {description && <div className="mt-0.5 text-micro text-fg-faint">{description}</div>}
      </div>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

export const inputClass =
  'h-6 min-w-0 rounded bg-canvas px-2 text-meta text-fg-strong ring-1 ring-line outline-none placeholder:text-fg-faint focus:ring-accent-500';

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  /** Starts the draft here instead of at `value`; blurring with it still saves, since it differs from `value`. */
  initialDraft?: string;
}

/**
 * Edits a saved value: commits on Enter or blur, Escape reverts. Give it `key={value}` so a saved value resets the draft.
 */
export function TextField({ label, value, onCommit, initialDraft, className = '', ...rest }: TextFieldProps) {
  const [draft, setDraft] = useState(initialDraft ?? value);
  const commit = () => {
    if (draft.trim() !== value) onCommit(draft.trim());
  };
  return (
    <input
      aria-label={label}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') setDraft(value);
      }}
      className={`${inputClass} ${className}`}
      {...rest}
    />
  );
}

/** The Claude models Settings offers, newest family first. */
export const CLAUDE_MODELS = [
  { id: 'claude-fable-5-2', label: 'Fable 5.2' },
  { id: 'claude-opus-5-5', label: 'Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
] as const;

interface ModelSelectProps {
  label: string;
  value: string;
  onChange: (model: string) => void;
}

/** A Claude model picker. A saved model not in the list stays selectable, so picking never loses it silently. */
export function ModelSelect({ label, value, onChange }: ModelSelectProps) {
  const known = CLAUDE_MODELS.some((model) => model.id === value);
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={`${inputClass} w-64 pr-1`}
    >
      {CLAUDE_MODELS.map((model) => (
        <option key={model.id} value={model.id}>
          {model.label} ({model.id})
        </option>
      ))}
      {!known && <option value={value}>{value}</option>}
    </select>
  );
}

interface IntervalSelectProps {
  label: string;
  value: number | null;
  options: readonly number[];
  onChange: (minutes: number | null) => void;
}

export function IntervalSelect({ label, value, options, onChange }: IntervalSelectProps) {
  const choices = value === null || options.includes(value) ? options : [...options, value].sort((a, b) => a - b);
  return (
    <select
      aria-label={label}
      value={value ?? 'off'}
      onChange={(event) => onChange(event.target.value === 'off' ? null : Number(event.target.value))}
      className={`${inputClass} w-44 pr-1`}
    >
      <option value="off">Off (manual only)</option>
      {choices.map((minutes) => (
        <option key={minutes} value={minutes}>
          Every {formatMinutes(minutes)}
        </option>
      ))}
    </select>
  );
}
