import { useThemeFromSettings } from '../../theme/current-theme';
import { TerminalPanel } from './TerminalPanel';

/** The terminal window's whole UI: the session tabs at full size, in the saved theme. */
export function TerminalWindow() {
  useThemeFromSettings();
  return (
    <main data-surface="chrome" className="h-full bg-panel text-ui text-fg">
      <TerminalPanel />
    </main>
  );
}
