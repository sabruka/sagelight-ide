import { useEffect, useState } from 'react';
import { viewForKey, type ViewId } from './shell/navigation';
import { TopBar } from './shell/TopBar';
import { VIEWS } from './shell/views';
import { useThemeFromSettings } from './theme/current-theme';
import { sagelight } from './api';
import { selectSpace } from './features/workspace/workspace-store';
import { SetupView } from './features/setup/SetupView';
import { useSetupGate } from './features/setup/setup-gate';

export function App() {
  const [active, setActive] = useState<ViewId>('intake');
  const ActiveView = VIEWS[active].Component;
  useThemeFromSettings();
  const gate = useSetupGate();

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

  // Start and Resume with Workspace as the terminal app bring its Space up.
  useEffect(
    () =>
      sagelight.workspace.onReveal((spaceId) => {
        selectSpace(spaceId);
        setActive('workspace');
      }),
    [],
  );

  // Nothing until settings say whether setup is done, so a new user never sees the app flash first.
  if (gate === 'loading') return <div className="h-full bg-canvas" />;
  if (gate === 'setup') return <SetupView onNavigate={setActive} />;

  return (
    <div className="relative flex h-full flex-col bg-canvas text-ui text-fg">
      <TopBar active={active} onSelect={setActive} />
      <main data-surface="page" className="flex min-h-0 flex-1 flex-col">
        <ActiveView navigate={setActive} />
      </main>
    </div>
  );
}
