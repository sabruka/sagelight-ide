import { useEffect, useState } from 'react';
import { viewForKey, type ViewId } from './shell/navigation';
import { TopBar } from './shell/TopBar';
import { VIEWS } from './shell/views';
import { usePetFromSettings } from './features/pet/current-pet';
import { useThemeFromSettings } from './theme/current-theme';

export function App() {
  const [active, setActive] = useState<ViewId>('intake');
  const ActiveView = VIEWS[active].Component;
  useThemeFromSettings();
  usePetFromSettings();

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
    </div>
  );
}
