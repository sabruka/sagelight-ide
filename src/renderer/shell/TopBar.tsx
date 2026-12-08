import { Pet } from '../features/pet/Pet';
import { useCurrentPet } from '../features/pet/current-pet';
import { VIEW_IDS, viewShortcut, type ViewId } from './navigation';
import { VIEWS } from './views';

interface TopBarProps {
  active: ViewId;
  onSelect: (id: ViewId) => void;
}

/** 80px tall, everything in it drawn at twice the size of the views' text. The app's name on the left, then one tab per view, and the owner's pet, if they picked one, on the right. */
export function TopBar({ active, onSelect }: TopBarProps) {
  const pet = useCurrentPet();
  return (
    <header
      data-surface="chrome"
      className="flex h-20 shrink-0 items-stretch gap-8 border-b border-line-soft bg-panel px-6"
    >
      <div className="flex items-center gap-4">
        <svg viewBox="0 0 1254 1254" width={32} height={32} aria-hidden="true" className="shrink-0 text-accent-400">
          <path fill="currentColor" fillRule="evenodd" d={GLYPH} />
        </svg>
        <span className="font-brand text-[26px] leading-10 font-semibold tracking-tight text-fg-strong">Sagelight</span>
      </div>
      <nav aria-label="Primary" className="flex items-stretch">
        {VIEW_IDS.map((id, index) => {
          const current = id === active;
          return (
            <button
              key={id}
              type="button"
              aria-current={current ? 'page' : undefined}
              title={`${VIEWS[id].label} (${viewShortcut(index)})`}
              onClick={() => onSelect(id)}
              className={`relative flex items-center px-6 text-[26px] leading-10 transition-colors ${
                current ? 'text-fg-strong' : 'text-fg-muted hover:bg-hover hover:text-fg'
              }`}
            >
              {VIEWS[id].label}
              {current && (
                <span aria-hidden="true" className="absolute inset-x-4 bottom-0 h-1 rounded-t bg-accent-400" />
              )}
            </button>
          );
        })}
      </nav>
      {pet && (
        <div className="ml-auto flex items-center">
          <Pet key={pet} id={pet} size={72} />
        </div>
      )}
    </header>
  );
}

/** The app glyph, resources/icon.svg, drawn in the current colour so every theme tints it. */
const GLYPH =
  'M293 68H923A269 269 0 0 1 1192 337V957L1017.5 619L860 852L771 630L61 1183L637.5 490.5L405.5 399L646 244ZM670 337a253 253 0 1 0 506 0a253 253 0 1 0 -506 0ZM690 337a233 233 0 1 0 466 0a233 233 0 1 0 -466 0Z';
