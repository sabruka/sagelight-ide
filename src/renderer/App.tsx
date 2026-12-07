import { useState } from 'react';
import { BottomPanel } from './shell/BottomPanel';
import { Sidebar } from './shell/Sidebar';
import { VIEWS, type ViewId } from './shell/views';
import { TerminalPanel } from './features/terminals/TerminalPanel';

export function App() {
  const [active, setActive] = useState<ViewId>('inbox');
  const ActiveView = VIEWS.find((view) => view.id === active)?.Component ?? VIEWS[0].Component;

  return (
    <div className="flex h-full bg-neutral-950 text-sm text-neutral-200">
      <Sidebar active={active} onSelect={setActive} />
      <div className="flex min-w-0 flex-1 flex-col">
        <main className="min-h-0 flex-1 overflow-auto">
          <ActiveView />
        </main>
        <BottomPanel title="Terminal">
          <TerminalPanel />
        </BottomPanel>
      </div>
    </div>
  );
}
