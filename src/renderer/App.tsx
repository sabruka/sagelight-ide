import { useEffect, useState } from 'react';
import { TerminalPanel } from './features/terminals/TerminalPanel';
import { BottomPanel } from './shell/BottomPanel';
import { viewForKey, type ViewId } from './shell/navigation';
import { TopBar } from './shell/TopBar';
import { VIEWS } from './shell/views';
import { useThemeFromSettings } from './theme/current-theme';

export function App() {
  const [active, setActive] = useState<ViewId>('intake');
  const ActiveView = VIEWS[active].Component;
  useThemeFromSettings();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const view = viewForKey(event);
      if (!view) return;
      event.preventDefault();
      setActive(view);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="flex h-full flex-col bg-canvas text-ui text-fg">
      <TopBar active={active} onSelect={setActive} />
      <main data-surface="page" className="flex min-h-0 flex-1 flex-col">
        <ActiveView navigate={setActive} />
      </main>
      <BottomPanel title="Terminal">
        <TerminalPanel />
      </BottomPanel>
    </div>
  );
}
