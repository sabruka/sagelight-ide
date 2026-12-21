import { useEffect, useState, type CSSProperties } from 'react';
import { viewForKey, type ViewId } from './shell/navigation';
import { TopBar } from './shell/TopBar';
import { VIEWS } from './shell/views';
import { Pet } from './features/pet/Pet';
import { useCurrentPet, usePetFromSettings } from './features/pet/current-pet';
import { PETS_SHOWN } from '@shared/domain';
import { useThemeFromSettings } from './theme/current-theme';
import { sagelight } from './api';
import { selectSpace } from './features/workspace/workspace-store';
import { SetupView } from './features/setup/SetupView';
import { useSetupGate } from './features/setup/setup-gate';

/** The top bar and the page header, 40px each: the pet's tile is as tall as both. */
const PET_TILE_PX = 80;

export function App() {
  const [active, setActive] = useState<ViewId>('intake');
  const ActiveView = VIEWS[active].Component;
  useThemeFromSettings();
  usePetFromSettings();
  const picked = useCurrentPet();
  const pet = PETS_SHOWN ? picked : null;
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
    <div
      className="relative flex h-full flex-col bg-canvas text-ui text-fg"
      // The pet's tile spans the top bar and the page header; both keep this much clear on the right.
      style={pet ? ({ '--pet-gutter': `${PET_TILE_PX}px` } as CSSProperties) : undefined}
    >
      <TopBar active={active} onSelect={setActive} />
      {pet && (
        <aside
          aria-label="Pet"
          className="absolute top-0 right-0 z-20 flex items-center justify-center border-b border-l border-line-soft bg-panel"
          style={{ width: PET_TILE_PX, height: PET_TILE_PX }}
        >
          <Pet key={pet} id={pet} size={PET_TILE_PX - 8} />
        </aside>
      )}
      <main data-surface="page" className="flex min-h-0 flex-1 flex-col">
        <ActiveView navigate={setActive} />
      </main>
    </div>
  );
}
