// The Factory's carrying pets on the move. One animation frame loop moves every one of them, writing each pet's spot and
// facing straight onto its element, so walking never renders React. A pet walks a rough curve to the next area, back
// along the same curve, then picks a fresh curve for its next trip. It stops while the owner points at it, focuses it
// or has its actions open. With reduced motion, the crew stands at the two ends of its trips instead.

import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { Facing, Spot } from './layout';
import { curveOf, headingOn, lengthOf, pointOn, seedOf, type Bounds } from './paths';
import { hashOf } from './scene';

/** Pixels a carrying pet walks each second, before its own pace. */
const WALK_SPEED = 70;
/** The longest step one frame takes, so a pet does not leap after the window was hidden. */
const LONGEST_FRAME_MS = 100;
/** A pet turns round only once it heads this much the other way, so a curve's bend never sets it flickering. */
const TURN = 0.3;

/** Where one pet of a crew walks: its ends, the floor it keeps to, and the frame its element is placed in. */
export interface Trip {
  /** Its task's key, which seeds its curves. */
  key: string;
  /** Its place in its crew. */
  index: number;
  /** How many pets are in its crew, to spread them along the way. */
  crew: number;
  /** Where it turns back at each end, as its top-left on the floor. */
  from: Spot;
  to: Spot;
  /** Where its top-left may go on the floor. */
  bounds: Bounds;
  /** The floor spot its element's `left` and `top` count from: its area's top-left. */
  origin: Spot;
}

interface Walker {
  element: HTMLElement;
  trip: Trip;
  /** How many round trips it finished: each picks its own curve. */
  trips: number;
  /** How far through this round trip: from 0 at home to 1 at the far end, and back home at 2. */
  progress: number;
  /** Its own pace, so a crew drifts apart rather than marching in step. */
  pace: number;
  facing: Facing;
}

const walkers = new Set<Walker>();
let frame: number | null = null;
let lastFrame: number | null = null;
let motion: MediaQueryList | null = null;

const reduced = (): boolean => motion?.matches ?? false;

/** Slow at each end, where it puts a box down or picks the next one up, quick in the middle. */
const ease = (t: number): number => t * t * (3 - 2 * t);

const curveNow = ({ trip, trips }: Walker) =>
  curveOf(trip.from, trip.to, seedOf(trip.key, trip.index, trips), trip.bounds);

/** Puts the pet where its progress says, facing the way it walks; with reduced motion, at one end, facing the other. */
function place(walker: Walker): void {
  const { element, trip } = walker;
  const curve = curveNow(walker);
  const progress = reduced() ? trip.index % 2 : walker.progress;
  const outward = progress < 1;
  const t = ease(outward ? progress : 2 - progress);
  const at = pointOn(curve, t);
  element.style.left = `${at.x - trip.origin.x}px`;
  element.style.top = `${at.y - trip.origin.y}px`;
  if (reduced()) {
    const towards = progress === 0 ? trip.to.x - trip.from.x : trip.from.x - trip.to.x;
    walker.facing = towards < 0 ? 'left' : 'right';
  } else {
    const heading = headingOn(curve, t);
    const across = outward ? heading.x : -heading.x;
    if (Math.abs(across) > TURN * Math.hypot(heading.x, heading.y)) walker.facing = across < 0 ? 'left' : 'right';
  }
  if (element.dataset.facing !== walker.facing) element.dataset.facing = walker.facing;
  // It holds a load out on the way there and comes back empty-handed.
  const leg = outward ? 'out' : 'back';
  if (element.dataset.leg !== leg) element.dataset.leg = leg;
}

/** Walks the pet on by `seconds`, unless the owner holds it, starting a new trip each time it gets home. */
function advance(walker: Walker, seconds: number): void {
  if (walker.element.matches(':hover, :focus-within, [data-held]')) return;
  walker.progress += (seconds * WALK_SPEED * walker.pace) / Math.max(lengthOf(curveNow(walker)), 1);
  while (walker.progress >= 2) {
    walker.progress -= 2;
    walker.trips += 1;
  }
}

function tick(now: number): void {
  const seconds = lastFrame === null ? 0 : Math.min(now - lastFrame, LONGEST_FRAME_MS) / 1000;
  lastFrame = now;
  for (const walker of walkers) {
    advance(walker, seconds);
    place(walker);
  }
  frame = walkers.size > 0 && !reduced() ? requestAnimationFrame(tick) : null;
  if (frame === null) lastFrame = null;
}

/** Runs the loop while any pet walks and motion is welcome; turning reduced motion off starts it again. */
function wake(): void {
  if (motion === null) {
    motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    motion.addEventListener('change', () => {
      for (const walker of walkers) place(walker);
      wake();
    });
  }
  if (frame === null && walkers.size > 0 && !reduced()) frame = requestAnimationFrame(tick);
}

/**
 * Walks the element along its trips while it is mounted. `trip` may change on any render, as while an area is dragged;
 * the pet keeps its place along the way, and the way follows the areas.
 */
export function useShuttle(ref: RefObject<HTMLElement | null>, trip: Trip): void {
  const latest = useRef(trip);
  const walker = useRef<Walker | null>(null);

  useLayoutEffect(() => {
    latest.current = trip;
    if (!walker.current) return;
    walker.current.trip = trip;
    place(walker.current);
  });

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const { key, index, crew, from, to } = latest.current;
    const seed = hashOf(`${key} ${index} walk`);
    const joined: Walker = {
      element,
      trip: latest.current,
      trips: 0,
      // Spread along the way, a little unevenly.
      progress: ((2 * index) / crew + ((seed % 1000) / 1000) * 0.4) % 2,
      pace: 0.85 + ((seed >>> 10) % 1000) / 1000 / 3.3,
      facing: to.x < from.x ? 'left' : 'right',
    };
    walker.current = joined;
    walkers.add(joined);
    wake();
    place(joined);
    return () => {
      walkers.delete(joined);
      walker.current = null;
    };
  }, [ref]);
}
