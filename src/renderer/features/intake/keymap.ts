interface Binding {
  /** `KeyboardEvent.key` values; the first is the one shown in hints. */
  keys: readonly [string, ...string[]];
  label: string;
}

/** The Intake keyboard map, in hint-bar order: the single source for key handling, tooltips and hints. */
export const INTAKE_BINDINGS = {
  next: { keys: ['j', 'ArrowDown'], label: 'Next' },
  previous: { keys: ['k', 'ArrowUp'], label: 'Previous' },
  'toggle-details': { keys: [' '], label: 'Details' },
  'bump-up': { keys: ['u'], label: 'Bump up' },
  'bump-down': { keys: ['d'], label: 'Bump down' },
  park: { keys: ['p'], label: 'Park' },
  snooze: { keys: ['s'], label: 'Snooze' },
  pin: { keys: ['P'], label: 'Pin' },
  merge: { keys: ['m'], label: 'Merge' },
  start: { keys: ['Enter'], label: 'Primary action' },
  open: { keys: ['o'], label: 'Open link' },
  refresh: { keys: ['r'], label: 'Refresh' },
  ask: { keys: ['/'], label: 'Ask Claude' },
} as const satisfies Record<string, Binding>;

export type IntakeCommand = keyof typeof INTAKE_BINDINGS;

const BY_KEY: ReadonlyMap<string, IntakeCommand> = new Map(
  (Object.keys(INTAKE_BINDINGS) as IntakeCommand[]).flatMap((command) =>
    INTAKE_BINDINGS[command].keys.map((key) => [key, command] as const),
  ),
);

export interface KeyInput {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  /** True when focus is in a text field, menu or other control that owns its keys. */
  editing: boolean;
}

export function commandForKey(input: KeyInput): IntakeCommand | null {
  if (input.editing || input.metaKey || input.ctrlKey || input.altKey) return null;
  return BY_KEY.get(input.key) ?? null;
}

const KEY_LABELS: Readonly<Record<string, string>> = {
  ' ': 'Space',
  Enter: '↵',
  ArrowDown: '↓',
  ArrowUp: '↑',
  P: '⇧P',
};

export const keyLabel = (key: string): string => KEY_LABELS[key] ?? key;

export const shortcutKey = (command: IntakeCommand): string => keyLabel(INTAKE_BINDINGS[command].keys[0]);

/** "Park (p)": a button title that teaches its shortcut. */
export const titleWithShortcut = (command: IntakeCommand): string =>
  `${INTAKE_BINDINGS[command].label} (${shortcutKey(command)})`;
