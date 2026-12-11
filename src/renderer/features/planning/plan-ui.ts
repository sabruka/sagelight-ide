// Planning's presentation rules: state colours, dates, word lists and the hold-to-drag gesture.

import type { IsoDate } from '@shared/domain';
import type { PlanState, Read } from '@shared/planning';

/** Each state's classes, from the plan-* theme tokens. Not Needed is faded. */
export const STATE_STYLE: Readonly<Record<PlanState, { box: string; dot: string; text: string }>> = {
  'not-started': {
    box: 'border-plan-not-started bg-plan-not-started/10',
    dot: 'bg-plan-not-started',
    text: 'text-plan-not-started',
  },
  'in-progress': {
    box: 'border-plan-in-progress bg-plan-in-progress/15',
    dot: 'bg-plan-in-progress',
    text: 'text-plan-in-progress',
  },
  blocked: { box: 'border-plan-blocked bg-plan-blocked/15', dot: 'bg-plan-blocked', text: 'text-plan-blocked' },
  completed: {
    box: 'border-plan-completed bg-plan-completed/15',
    dot: 'bg-plan-completed',
    text: 'text-plan-completed',
  },
  'not-needed': {
    box: 'border-plan-not-needed bg-plan-not-needed/10 opacity-60',
    dot: 'bg-plan-not-needed',
    text: 'text-plan-not-needed',
  },
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Dec 3", or "Dec 3, 2025" outside the current year. */
export function shortDate(iso: IsoDate, now: Date): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const day = `${MONTHS[date.getMonth()]} ${date.getDate()}`;
  return date.getFullYear() === now.getFullYear() ? day : `${day}, ${date.getFullYear()}`;
}

/** A word list as typed: comma-separated, blanks dropped. */
export const parseWords = (text: string): string[] =>
  text
    .split(',')
    .map((word) => word.trim())
    .filter((word) => word !== '');

export const formatWords = (words: readonly string[]): string => words.join(', ');

/** One source's last read, in a line: "Read Dec 3", "Couldn't read: …", or "Not read yet". */
export function readLine(read: Read<unknown>, now: Date): string {
  if (read.status === 'unread') return 'Not read yet';
  if (read.status === 'ok') return `Read ${shortDate(read.at, now)}`;
  return `Couldn't read (${shortDate(read.at, now)}): ${read.message}`;
}

/** How long a node must be held before it moves. */
export const HOLD_MS = 1000;
/** Moving further than this before the hold ends is neither a click nor a drag. */
export const SLOP_PX = 5;

export type HoldPhase = 'idle' | 'pressing' | 'cancelled' | 'dragging';

/**
 * The press-and-hold gesture on a node: a press that lifts before HOLD_MS without moving is a click; held HOLD_MS, it
 * drags; moved first, it is neither.
 */
export class HoldGesture {
  phase: HoldPhase = 'idle';
  private startX = 0;
  private startY = 0;

  press(x: number, y: number): void {
    this.phase = 'pressing';
    this.startX = x;
    this.startY = y;
  }

  /** The hold timer fired. True when the node now drags. */
  held(): boolean {
    if (this.phase !== 'pressing') return false;
    this.phase = 'dragging';
    return true;
  }

  /** True when the node should follow the pointer. */
  move(x: number, y: number): boolean {
    if (this.phase === 'pressing' && Math.hypot(x - this.startX, y - this.startY) > SLOP_PX) this.phase = 'cancelled';
    return this.phase === 'dragging';
  }

  /** What the lift means. */
  release(): 'click' | 'drop' | 'none' {
    const was = this.phase;
    this.phase = 'idle';
    return was === 'pressing' ? 'click' : was === 'dragging' ? 'drop' : 'none';
  }
}

/** The page's visibility, as `document` gives it. */
export interface VisiblePage {
  readonly hidden: boolean;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface IntervalClock {
  setInterval(fn: () => void, ms: number): number;
  clearInterval(timer: number): void;
}

/**
 * Runs `tick` every `ms` while the page is shown: paused while the window is hidden, and `back` once when it shows
 * again (the timer then starts over). Returns the stop.
 */
export function visibleInterval(
  tick: () => void,
  back: () => void,
  ms: number,
  page: VisiblePage = document,
  clock: IntervalClock = window,
): () => void {
  let timer: number | null = null;
  const start = () => {
    if (timer === null) timer = clock.setInterval(tick, ms);
  };
  const pause = () => {
    if (timer !== null) clock.clearInterval(timer);
    timer = null;
  };
  const changed = () => {
    if (page.hidden) return pause();
    back();
    start();
  };
  if (!page.hidden) start();
  page.addEventListener('visibilitychange', changed);
  return () => {
    pause();
    page.removeEventListener('visibilitychange', changed);
  };
}

/**
 * `next`, each node carrying the size React Flow measured for its id in `current`. Without it, fresh node objects hide
 * until React Flow measures them again, and its resize observer never fires for a node whose size did not change.
 */
export function keepMeasured<N extends { id: string; measured?: { width?: number; height?: number } }>(
  next: readonly N[],
  current: readonly N[],
): N[] {
  const sizes = new Map(current.flatMap((node) => (node.measured ? [[node.id, node.measured] as const] : [])));
  return next.map((node) => {
    const size = sizes.get(node.id);
    return size && !node.measured ? { ...node, measured: size } : node;
  });
}
