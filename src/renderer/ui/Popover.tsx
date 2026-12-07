import { useEffect, useRef, type ReactNode } from 'react';

const MARGIN_PX = 8;

interface PopoverProps {
  open: boolean;
  onClose: () => void;
  /** The trigger. The panel anchors to it. */
  anchor: ReactNode;
  align?: 'start' | 'end';
  children: ReactNode;
}

/** Places the panel below its anchor, or above when it would spill out of the nearest `data-popover-bounds`. */
function place(panel: HTMLDivElement | null) {
  const anchor = panel?.parentElement;
  if (!panel || !anchor) return;
  const bounds = panel.closest('[data-popover-bounds]')?.getBoundingClientRect() ?? { bottom: window.innerHeight };
  const fitsBelow = anchor.getBoundingClientRect().bottom + panel.offsetHeight + MARGIN_PX <= bounds.bottom;
  panel.dataset.side = fitsBelow ? 'below' : 'above';
}

/** A floating panel that closes on Escape or a click outside. */
export function Popover({ open, onClose, anchor, align = 'end', children }: PopoverProps) {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, onClose]);

  return (
    <div ref={root} className="relative inline-flex">
      {anchor}
      {open && (
        <div
          ref={place}
          className={`absolute top-full z-30 mt-1 w-max max-w-md min-w-56 rounded-md bg-raised p-1 shadow-xl ring-1 shadow-black/50 ring-line data-[side=above]:top-auto data-[side=above]:bottom-full data-[side=above]:mt-0 data-[side=above]:mb-1 ${align === 'end' ? 'right-0' : 'left-0'}`}
        >
          {children}
        </div>
      )}
    </div>
  );
}
