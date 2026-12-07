import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';

const MIN_HEIGHT = 120;
const MAX_SHARE = 0.8;

interface BottomPanelProps {
  title: string;
  children: ReactNode;
}

/** VS Code-style bottom panel: drag the top edge to resize, toggle to collapse. */
export function BottomPanel({ title, children }: BottomPanelProps) {
  const [height, setHeight] = useState(240);
  const [collapsed, setCollapsed] = useState(false);
  const drag = useRef<{ startY: number; startHeight: number } | null>(null);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startY: event.clientY, startHeight: height };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const next = drag.current.startHeight + drag.current.startY - event.clientY;
    setHeight(Math.min(Math.max(next, MIN_HEIGHT), window.innerHeight * MAX_SHARE));
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  return (
    <section
      aria-label={title}
      data-surface="chrome"
      className="relative flex shrink-0 flex-col border-t border-line bg-panel"
    >
      {!collapsed && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={`Resize ${title}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          className="absolute inset-x-0 -top-0.5 z-10 h-1 cursor-row-resize transition-colors hover:bg-accent-500/60"
        />
      )}
      <header className="flex h-8 shrink-0 items-center gap-2 px-3">
        <Icon name="terminal" size={13} className="text-fg-faint" />
        <span className="font-display text-micro font-semibold tracking-wider text-fg-muted uppercase">{title}</span>
        <Button
          variant="ghost"
          icon={collapsed ? 'chevron-up' : 'chevron-down'}
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Show ${title}` : `Hide ${title}`}
          title={collapsed ? `Show ${title}` : `Hide ${title}`}
          onClick={() => setCollapsed((value) => !value)}
          className="ml-auto"
        />
      </header>
      {!collapsed && (
        <div className="min-h-0 overflow-hidden" style={{ height }}>
          {children}
        </div>
      )}
    </section>
  );
}
