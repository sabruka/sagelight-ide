// The rough curves a carrying crew walks between two areas: a fresh one for each trip, picked by a seed, so the same
// seed draws the same curve and a test can replay it. Pure, so the shapes are tested without the view.

import type { Spot } from './layout';
import { hashOf } from './scene';

/** A cubic Bézier: where it starts and ends, and the two points that bend it. */
export interface Curve {
  from: Spot;
  bend: readonly [Spot, Spot];
  to: Spot;
}

/** The rectangle a curve keeps within. */
export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * How far each bend swings off the straight line, as fractions of the line's length: least and most. A bow swings both
 * bends to one side; a snake swings them to opposite sides, where they partly cancel, so it swings further.
 */
const SWING = { bow: [0.1, 0.32], snake: [0.22, 0.34] } as const;
/** How often a trip snakes rather than bows. */
const SNAKES = 0.35;

/** A stream of numbers from 0 up to 1, the same stream for the same seed (mulberry32). */
function randoms(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(value, high));

/**
 * A rough curve from `from` to `to`: each bend sits partway along the straight line and swings off it, so a trip bows
 * to one side or snakes. The bends stay within `bounds`, and so the whole curve does whenever its ends do.
 */
export function curveOf(from: Spot, to: Spot, seed: number, bounds: Bounds): Curve {
  const next = randoms(seed);
  const across = { x: to.x - from.x, y: to.y - from.y };
  const length = Math.hypot(across.x, across.y);
  const normal = length === 0 ? { x: 0, y: 0 } : { x: -across.y / length, y: across.x / length };
  const side = next() < 0.5 ? -1 : 1;
  const snake = next() < SNAKES;
  const [least, most] = snake ? SWING.snake : SWING.bow;
  const bendAt = (along: number, towards: number): Spot => {
    const swing = towards * (least + next() * (most - least)) * length;
    return {
      x: clamp(from.x + across.x * along + normal.x * swing, bounds.left, bounds.right),
      y: clamp(from.y + across.y * along + normal.y * swing, bounds.top, bounds.bottom),
    };
  };
  return { from, bend: [bendAt(0.2 + next() * 0.2, side), bendAt(0.6 + next() * 0.2, snake ? -side : side)], to };
}

/** The point `t` of the way along the curve, from 0 at its start to 1 at its end. */
export function pointOn({ from, bend: [one, two], to }: Curve, t: number): Spot {
  const u = 1 - t;
  const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return { x: a * from.x + b * one.x + c * two.x + d * to.x, y: a * from.y + b * one.y + c * two.y + d * to.y };
}

/** Which way the curve heads at `t`, and how fast for each step of `t`: its derivative. */
export function headingOn({ from, bend: [one, two], to }: Curve, t: number): Spot {
  const u = 1 - t;
  const [a, b, c] = [3 * u * u, 6 * u * t, 3 * t * t];
  return {
    x: a * (one.x - from.x) + b * (two.x - one.x) + c * (to.x - two.x),
    y: a * (one.y - from.y) + b * (two.y - one.y) + c * (to.y - two.y),
  };
}

/** About how long the curve is: the length of a line through sixteen points along it. */
export function lengthOf(curve: Curve): number {
  let length = 0;
  let previous = curve.from;
  for (let step = 1; step <= 16; step += 1) {
    const point = pointOn(curve, step / 16);
    length += Math.hypot(point.x - previous.x, point.y - previous.y);
    previous = point;
  }
  return length;
}

/** A seed for each trip of each pet in a crew: from its task's key, its place in the crew and how many trips it made. */
export const seedOf = (key: string, pet: number, trip: number): number => hashOf(`${key} ${pet} ${trip}`);
