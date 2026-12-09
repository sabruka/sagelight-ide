import { useEffect, useRef, useState } from 'react';
import type { WorkspaceSnapshot } from '@shared/domain';
import { unseenDone } from '../features/workspace/agent-state';
import { useWorkspaceSnapshot } from '../features/workspace/workspace-store';
import { VIEW_IDS, viewShortcut, type ViewId } from './navigation';
import { VIEWS } from './views';

interface TopBarProps {
  active: ViewId;
  onSelect: (id: ViewId) => void;
}

/**
 * The app's name on the left, then one tab per view. The pet's corner tile (App) keeps the right edge clear. The
 * Workspace tab glows yellow while a Space's Claude waits on the owner, else green while a Space finished since the
 * owner last looked at the Workspace.
 */
export function TopBar({ active, onSelect }: TopBarProps) {
  const { snapshot } = useWorkspaceSnapshot();
  const needsYou = snapshot?.spaces.some((space) => space.agent === 'waiting') ?? false;
  const finished = useUnseenDone(snapshot, active === 'workspace') && !needsYou;
  return (
    <header
      data-surface="chrome"
      className="flex h-10 shrink-0 items-stretch gap-4 border-b border-line-soft bg-panel pr-[calc(var(--pet-gutter,0px)+12px)] pl-3"
    >
      <div className="flex items-center gap-2">
        <svg viewBox="0 0 1254 1254" width={16} height={16} aria-hidden="true" className="shrink-0 text-accent-400">
          <path fill="currentColor" fillRule="evenodd" d={GLYPH} />
        </svg>
        <span className="font-brand text-ui font-semibold tracking-tight text-fg-strong">Sagelight</span>
      </div>
      <nav aria-label="Primary" className="flex items-stretch">
        {VIEW_IDS.map((id, index) => {
          const current = id === active;
          const glowing = id === 'workspace' && needsYou;
          const done = id === 'workspace' && finished;
          const note = glowing ? 'Claude needs you' : done ? 'Claude finished' : undefined;
          return (
            <button
              key={id}
              type="button"
              aria-current={current ? 'page' : undefined}
              title={`${VIEWS[id].label}${note ? `: ${note}` : ''} (${viewShortcut(index)})`}
              aria-description={note}
              data-needs-you={glowing ? '' : undefined}
              data-finished={done ? '' : undefined}
              onClick={() => onSelect(id)}
              className={`relative flex items-center px-3 transition-colors ${
                current ? 'text-fg-strong' : 'text-fg-muted hover:bg-hover hover:text-fg'
              }`}
            >
              {VIEWS[id].label}
              {current && (
                <span aria-hidden="true" className="absolute inset-x-2 bottom-0 h-0.5 rounded-t bg-accent-400" />
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}

/** Whether a Space finished since the owner last looked at the Workspace. */
function useUnseenDone(snapshot: WorkspaceSnapshot | null, looking: boolean): boolean {
  const before = useRef<WorkspaceSnapshot | null>(null);
  const [unseen, setUnseen] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!snapshot) return;
    const was = before.current;
    before.current = snapshot;
    setUnseen((current) => unseenDone(current, was, snapshot, looking));
  }, [snapshot, looking]);
  return unseen.size > 0;
}

/** The app glyph, resources/icon.svg, drawn in the current colour so every theme tints it. */
const GLYPH =
  'M293 68H923A269 269 0 0 1 1192 337V957L1017.5 619L860 852L771 630L61 1183L637.5 490.5L405.5 399L646 244ZM670 337a253 253 0 1 0 506 0a253 253 0 1 0 -506 0ZM690 337a233 233 0 1 0 466 0a233 233 0 1 0 -466 0Z';
