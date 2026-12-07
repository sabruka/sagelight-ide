import { SessionsList } from '../features/terminals/SessionsList';
import { Icon } from '../ui/Icon';
import { VIEW_IDS, viewShortcut, type ViewId } from './navigation';
import { VIEWS } from './views';

interface SidebarProps {
  active: ViewId;
  onSelect: (id: ViewId) => void;
}

export function Sidebar({ active, onSelect }: SidebarProps) {
  return (
    <nav
      aria-label="Primary"
      data-surface="chrome"
      className="flex w-52 shrink-0 flex-col border-r border-line-soft bg-panel"
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line-soft px-3">
        <svg viewBox="0 0 1254 1254" width={16} height={16} aria-hidden="true" className="shrink-0 text-accent-400">
          <path fill="currentColor" fillRule="evenodd" d={GLYPH} />
        </svg>
        <span className="font-brand text-ui font-semibold tracking-tight text-fg-strong">Sagelight</span>
      </div>
      <div className="flex flex-col gap-px p-1.5">
        {VIEW_IDS.map((id, index) => {
          const { label, icon } = VIEWS[id];
          const current = id === active;
          return (
            <button
              key={id}
              type="button"
              aria-current={current ? 'page' : undefined}
              title={`${label} (${viewShortcut(index)})`}
              onClick={() => onSelect(id)}
              className={`group relative flex h-7 items-center gap-2.5 rounded px-2 text-left transition-colors ${
                current ? 'bg-raised text-fg-strong' : 'text-fg-muted hover:bg-hover hover:text-fg'
              }`}
            >
              {current && (
                <span aria-hidden="true" className="absolute inset-y-1.5 left-0 w-0.5 rounded bg-accent-400" />
              )}
              <Icon name={icon} size={15} className={current ? 'text-accent-300' : undefined} />
              <span className="flex-1">{label}</span>
              <span className="text-micro text-fg-faint opacity-0 transition-opacity group-hover:opacity-100">
                {viewShortcut(index)}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex min-h-0 flex-1 flex-col border-t border-line-soft">
        <div className="px-3 pt-2.5 pb-1 font-display text-micro font-semibold tracking-wider text-fg-faint uppercase">
          Sessions
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          <SessionsList />
        </div>
      </div>
    </nav>
  );
}

/** The app glyph, resources/icon.svg, drawn in the current colour so every theme tints it. */
const GLYPH =
  'M293 68H923A269 269 0 0 1 1192 337V957L1017.5 619L860 852L771 630L61 1183L637.5 490.5L405.5 399L646 244ZM670 337a253 253 0 1 0 506 0a253 253 0 1 0 -506 0ZM690 337a233 233 0 1 0 466 0a233 233 0 1 0 -466 0Z';
