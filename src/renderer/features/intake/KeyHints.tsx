import { Kbd } from '../../ui/Kbd';
import { INTAKE_BINDINGS, shortcutKey, type IntakeCommand } from './keymap';

/** Paired commands share one hint; the rest use their binding's label. */
const HINTS: readonly { commands: readonly [IntakeCommand, ...IntakeCommand[]]; label?: string }[] = [
  { commands: ['next', 'previous'], label: 'Select' },
  { commands: ['bump-up', 'bump-down'], label: 'Bump' },
  { commands: ['park'] },
  { commands: ['snooze'] },
  { commands: ['merge'] },
  { commands: ['start'] },
  { commands: ['open'] },
  { commands: ['toggle-details'] },
  { commands: ['refresh'] },
];

/** Start's hint shows only while sessions are enabled. */
export function KeyHints({ sessionsEnabled }: { sessionsEnabled: boolean }) {
  return (
    <footer
      aria-label="Keyboard shortcuts"
      className="flex h-7 shrink-0 items-center gap-4 overflow-hidden border-t border-line-soft bg-panel px-4 text-micro whitespace-nowrap text-fg-faint"
    >
      {HINTS.filter(({ commands }) => sessionsEnabled || !commands.includes('start')).map(({ commands, label }) => (
        <span key={commands.join()} className="flex items-center gap-1">
          {commands.map((command) => (
            <Kbd key={command}>{shortcutKey(command)}</Kbd>
          ))}
          <span className="ml-0.5">{label ?? INTAKE_BINDINGS[commands[0]].label}</span>
        </span>
      ))}
    </footer>
  );
}
