import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

export interface MenuItem {
  id: string;
  label: string;
  hint?: string;
  icon?: IconName;
  /** Drawn where the icon goes, such as a pet's thumbnail. */
  graphic?: ReactNode;
  /** Makes the item one choice of several: the picked one is ticked, and the menu opens on it. */
  checked?: boolean;
  /** Shown and focusable, but picking it does nothing: for saying why an action is unavailable. */
  disabled?: boolean;
  /** Set apart under a divider and drawn in the danger color: for an action that throws work away. */
  danger?: boolean;
  /** Starts a section of the menu under this heading, such as the item the actions after it are for. */
  section?: string;
  onSelect: () => void;
}

interface Section {
  heading: string | undefined;
  entries: { item: MenuItem; index: number }[];
}

/** The items in runs: one before the first heading, if any, then one per heading. */
function sectionsOf(items: readonly MenuItem[]): Section[] {
  const sections: Section[] = [];
  items.forEach((item, index) => {
    if (sections.length === 0 || item.section !== undefined) sections.push({ heading: item.section, entries: [] });
    sections.at(-1)!.entries.push({ item, index });
  });
  return sections;
}

const STEP: Readonly<Record<string, number>> = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 };

interface MenuProps {
  label: string;
  items: readonly MenuItem[];
  /** Extra content under the items, such as a date field. */
  children?: ReactNode;
}

/** A keyboard-first menu: focus starts on the checked item, else the first; arrows or j/k move, Enter picks. */
export function Menu({ label, items, children }: MenuProps) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [start] = useState(() =>
    Math.max(
      items.findIndex((item) => item.checked === true),
      0,
    ),
  );

  useEffect(() => {
    refs.current[start]?.focus();
  }, [start]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = STEP[event.key];
    const index = refs.current.findIndex((item) => item === document.activeElement);
    if (step === undefined || index === -1) return;
    event.preventDefault();
    refs.current[(index + step + items.length) % items.length]?.focus();
  };

  const button = (item: MenuItem, index: number) => (
    <button
      key={item.id}
      ref={(element) => {
        refs.current[index] = element;
      }}
      type="button"
      role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={item.checked}
      aria-disabled={item.disabled || undefined}
      onClick={item.disabled ? undefined : item.onSelect}
      className={`flex ${item.graphic ? 'items-center' : 'items-start'} gap-2 rounded px-2 py-1 text-left text-meta text-fg outline-none hover:bg-hover focus:bg-hover aria-disabled:cursor-default aria-disabled:hover:bg-transparent ${item.danger ? 'mt-1 border-t border-line-soft pt-1.5' : ''}`}
    >
      {item.graphic ??
        (item.icon && (
          <Icon name={item.icon} size={13} className={`mt-[3px] ${item.danger ? 'text-bad' : 'text-fg-muted'}`} />
        ))}
      <span className="flex min-w-0 flex-col">
        <span className={item.danger ? 'text-bad' : item.disabled ? 'text-fg-muted' : 'text-fg-strong'}>
          {item.label}
        </span>
        {item.hint && <span className="text-micro text-fg-faint">{item.hint}</span>}
      </span>
      {item.checked && <Icon name="check" size={12} className="ml-auto self-center text-accent-300" />}
    </button>
  );

  return (
    <div role="menu" aria-label={label} onKeyDown={onKeyDown} className="flex flex-col">
      {sectionsOf(items).map(({ heading, entries }, section) =>
        heading === undefined ? (
          <Fragment key="">{entries.map(({ item, index }) => button(item, index))}</Fragment>
        ) : (
          <div
            key={entries[0]!.item.id}
            role="group"
            aria-label={heading}
            className={`flex flex-col ${section > 0 ? 'mt-1 border-t border-line-soft pt-1' : ''}`}
          >
            <span aria-hidden="true" className="px-2 pt-0.5 pb-0.5 font-mono text-micro text-fg-faint">
              {heading}
            </span>
            {entries.map(({ item, index }) => button(item, index))}
          </div>
        ),
      )}
      {children}
    </div>
  );
}
