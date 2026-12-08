import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { isInside, isStrayPointer } from './pointer';

const MARGIN_PX = 8;

interface TriggerProps {
  'aria-describedby'?: string;
  onPointerEnter?: (event: PointerEvent) => void;
  onFocus?: (event: FocusEvent) => void;
  onBlur?: (event: FocusEvent) => void;
  onClick?: (event: MouseEvent) => void;
}

interface HoverCardProps {
  content: ReactNode;
  /** The trigger. It must be focusable. */
  children: ReactElement<TriggerProps>;
  align?: 'start' | 'end';
}

/** Places the card below its trigger, or above when it would spill out of the window. */
function place(panel: HTMLDivElement | null) {
  const anchor = panel?.parentElement;
  if (!panel || !anchor) return;
  const fitsBelow = anchor.getBoundingClientRect().bottom + panel.offsetHeight + MARGIN_PX <= window.innerHeight;
  panel.dataset.side = fitsBelow ? 'below' : 'above';
}

/**
 * A small card that explains its trigger, in place of a native `title`. Opens on hover, focus and click; closes on
 * Escape, blur, a click outside, and a pointer leave. Stray leaves far outside the window are ignored (see pointer.ts).
 */
export function HoverCard({ content, children, align = 'start' }: HoverCardProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      close();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, close]);

  const trigger = cloneElement(children, {
    'aria-describedby': open ? id : undefined,
    onPointerEnter: (event: PointerEvent) => {
      children.props.onPointerEnter?.(event);
      setOpen(true);
    },
    onFocus: (event: FocusEvent) => {
      children.props.onFocus?.(event);
      setOpen(true);
    },
    onBlur: (event: FocusEvent) => {
      children.props.onBlur?.(event);
      // The trigger's parent is the card's root: moving focus into the card keeps it open.
      if (!event.currentTarget.parentElement?.contains(event.relatedTarget as Node | null)) close();
    },
    onClick: (event: MouseEvent) => {
      children.props.onClick?.(event);
      setOpen(true);
    },
  });

  return (
    <span
      ref={root}
      className="relative inline-flex"
      onPointerLeave={(event) => {
        const { clientX: x, clientY: y } = event;
        if (!isInside(event.currentTarget, x, y) && !isStrayPointer(x, y)) close();
      }}
    >
      {trigger}
      {open && (
        <div
          ref={place}
          id={id}
          role="tooltip"
          className={`absolute top-full z-30 mt-1 w-max max-w-sm rounded-md bg-raised px-2.5 py-2 text-meta text-fg shadow-xl ring-1 shadow-black/50 ring-line select-text data-[side=above]:top-auto data-[side=above]:bottom-full data-[side=above]:mt-0 data-[side=above]:mb-1 ${align === 'end' ? 'right-0' : 'left-0'}`}
        >
          {content}
        </div>
      )}
    </span>
  );
}
