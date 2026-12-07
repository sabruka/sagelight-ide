import { SessionsList } from '../features/terminals/SessionsList';
import { VIEWS, type ViewId } from './views';

interface SidebarProps {
  active: ViewId;
  onSelect: (id: ViewId) => void;
}

export function Sidebar({ active, onSelect }: SidebarProps) {
  return (
    <nav
      aria-label="Primary"
      className="flex w-44 shrink-0 flex-col gap-1 border-r border-neutral-800 bg-neutral-900 p-2"
    >
      <div className="px-2 pt-1 pb-3 text-xs font-semibold tracking-widest text-neutral-500 uppercase">Sagelight</div>
      {VIEWS.map((view) => (
        <button
          key={view.id}
          type="button"
          aria-current={view.id === active ? 'page' : undefined}
          onClick={() => onSelect(view.id)}
          className={`rounded px-2 py-1.5 text-left transition-colors ${
            view.id === active ? 'bg-neutral-800 text-neutral-50' : 'text-neutral-400 hover:bg-neutral-800/60'
          }`}
        >
          {view.label}
        </button>
      ))}
      <div className="mt-3 border-t border-neutral-800 pt-2">
        <SessionsList />
      </div>
    </nav>
  );
}
