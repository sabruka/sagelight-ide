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
import { isOver, isStrayPointer } from './pointer';

const MARGIN_PX = 8;
/** Between the trigger and the card. */
const GAP_PX = 4;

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
  /** Keeps the card shut, as while a menu opened from the trigger shows in its place. */
  disabled?: boolean;
}

/**
 * Places the card below its trigger, or above when it would spill out of the bottom, and slides it sideways to stay
 * inside the window. Fixed to the window, so no scrolling list or panel around the trigger cuts it off.
 */
function place(panel: HTMLDivElement | null, align: 'start' | 'end') {
  const anchor = panel?.parentElement;
  if (!panel || !anchor) return;
  const trigger = anchor.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = panel;
  const fitsBelow = trigger.bottom + GAP_PX + height + MARGIN_PX <= window.innerHeight;
  panel.dataset.side = fitsBelow ? 'below' : 'above';
  const top = fitsBelow ? trigger.bottom + GAP_PX : trigger.top - GAP_PX - height;
  const wanted = align === 'end' ? trigger.right - width : trigger.left;
  const left = Math.max(MARGIN_PX, Math.min(wanted, window.innerWidth - MARGIN_PX - width));
  panel.style.top = `${Math.max(MARGIN_PX, top)}px`;
  panel.style.left = `${left}px`;
}

/**
 * A small card that explains its trigger, in place of a native `title`. Opens on hover, focus and click; closes on
 * Escape, blur, a click outside, and a pointer leave, including onto a neighbour drawn over the trigger. Stray leaves far
 * outside the window are ignored (see pointer.ts).
 */
export function HoverCard({ content, children, align = 'start', disabled = false }: HoverCardProps) {
  // Hovered, focused or clicked; it shows unless disabled.
  const [asked, setAsked] = useState(false);
  const open = asked && !disabled;
  const root = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLDivElement | null>(null);
  const id = useId();
  const close = useCallback(() => setAsked(false), []);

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
    // Fixed to the window: a resize or a scroll moves the trigger out from under it.
    const follow = () => place(card.current, align);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', follow);
    document.addEventListener('scroll', follow, true);
    return () => {
      window.removeEventListener('resize', follow);
      document.removeEventListener('scroll', follow, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, close, align]);

  const trigger = cloneElement(children, {
    'aria-describedby': open ? id : undefined,
    onPointerEnter: (event: PointerEvent) => {
      children.props.onPointerEnter?.(event);
      setAsked(true);
    },
    onFocus: (event: FocusEvent) => {
      children.props.onFocus?.(event);
      setAsked(true);
    },
    onBlur: (event: FocusEvent) => {
      children.props.onBlur?.(event);
      // The trigger's parent is the card's root: moving focus into the card keeps it open.
      if (!event.currentTarget.parentElement?.contains(event.relatedTarget as Node | null)) close();
    },
    onClick: (event: MouseEvent) => {
      children.props.onClick?.(event);
      setAsked(true);
    },
  });

  return (
    <span
      ref={root}
      className="relative inline-flex"
      onPointerLeave={(event) => {
        const { clientX: x, clientY: y } = event;
        if (!isOver(event.currentTarget, x, y) && !isStrayPointer(x, y)) close();
      }}
    >
      {trigger}
      {open && (
        <div
          ref={(panel) => {
            card.current = panel;
            place(panel, align);
          }}
          id={id}
          role="tooltip"
          className="fixed z-50 w-max max-w-[min(24rem,calc(100vw-16px))] rounded-md bg-raised px-2.5 py-2 text-meta text-fg shadow-xl ring-1 shadow-black/50 ring-line select-text"
        >
          {content}
        </div>
      )}
    </span>
  );
}
