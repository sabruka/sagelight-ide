import { useRef, useState, type PointerEvent, type ReactNode } from 'react';

const MIN_HEIGHT = 120;
const MAX_SHARE = 0.8;

interface BottomPanelProps {
  title: string;
  children: ReactNode;
}

/** VS Code-style bottom panel: drag the top edge to resize, toggle to collapse. */
export function BottomPanel({ title, children }: BottomPanelProps) {
  const [height, setHeight] = useState(260);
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
    <section aria-label={title} className="flex shrink-0 flex-col border-t border-neutral-800 bg-neutral-900">
      {!collapsed && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={`Resize ${title}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          className="h-1 cursor-row-resize hover:bg-sky-600/60"
        />
      )}
      <header className="flex items-center justify-between px-3 py-1 text-xs text-neutral-400">
        <span className="font-semibold tracking-wide uppercase">{title}</span>
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((value) => !value)}
          className="rounded px-1.5 hover:bg-neutral-800"
        >
          {collapsed ? 'Show' : 'Hide'}
        </button>
      </header>
      {!collapsed && (
        <div className="min-h-0 overflow-hidden" style={{ height }}>
          {children}
        </div>
      )}
    </section>
  );
}
