// Where things stand on the Factory's floor, in pixels: each area from the layout's fractions and the floor's size, each
// task's spot in its area, a playing pair either side of its object, and where a carrying crew turns back at each end
// of its trips. Pure, so the geometry is tested without the view.

import type { FactoryPoint } from '@shared/factory';

export interface Size {
  width: number;
  height: number;
}

/** A point in pixels. */
export interface Spot {
  x: number;
  y: number;
}

/** An area's circle. */
export const RADIUS = 100;
/** The area's name, under its circle. */
export const LABEL = { gap: 8, height: 24 };
/** Each task's spot in its area: two columns, up to three rows. */
export const CELL = { width: 84, height: 58 };
const COLUMNS = 2;
export const CELLS = 6;
export const PET = 54;
/** The box beside a pet. */
export const BOX = 30;
/** A task nobody has picked up, or one that shipped. */
export const PACKAGE = 50;
/** How far outside the next area's circle a carrying pet's box waits. */
const DROP_GAP = 6;
/** How far a pet overlaps the object it stands by, so the two read as together; a playing pair, closer still. */
const TUCK = 8;
const PAIR_TUCK = 14;
/** How far round the next circle, in radians, each task's pile of loads sits from the next, by its slot in its area. */
const PILE_TURN = 0.34;
/** How far apart a carrying crew's pets stand, across their way, at each end of their trips. */
const CREW_SPREAD = 14;

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(value, high));

/** Where an area's centre is on a floor of `size`: at its fractions, but far enough in that its circle and name fit. */
export function centreOf(point: FactoryPoint, size: Size): Spot {
  return {
    x: clamp(point.x * size.width, RADIUS, size.width - RADIUS),
    y: clamp(point.y * size.height, RADIUS, size.height - RADIUS - LABEL.gap - LABEL.height),
  };
}

/** The point an area dragged to centre on `spot` drops at: kept on the floor, as fractions of it. */
export function pointAt(spot: Spot, size: Size): FactoryPoint {
  const centre = centreOf({ x: spot.x / size.width, y: spot.y / size.height }, size);
  return { x: clamp(centre.x / size.width, 0, 1), y: clamp(centre.y / size.height, 0, 1) };
}

/** Where `count` tasks sit in an area, each cell's top-left from the circle's: centred, two to a row. */
export function cellsOf(count: number): Spot[] {
  const rows = Math.ceil(count / COLUMNS);
  const top = RADIUS - (rows * CELL.height) / 2;
  return Array.from({ length: count }, (_, index) => {
    const row = Math.floor(index / COLUMNS);
    const inRow = Math.min(COLUMNS, count - row * COLUMNS);
    const column = index % COLUMNS;
    return { x: RADIUS - (inRow * CELL.width) / 2 + column * CELL.width, y: top + row * CELL.height };
  });
}

/** A pet's top-left in its cell, standing on the cell's floor at its left. */
export const petIn = (cell: Spot): Spot => ({ x: cell.x + 2, y: cell.y + CELL.height - PET });

/** The top-left of the box beside a pet standing at `pet`. */
export const boxBeside = (pet: Spot): Spot => ({ x: pet.x + PET - TUCK, y: pet.y + PET - BOX });

export type Facing = 'left' | 'right';

/** A pet's top-left and the way it looks. */
export interface Placed {
  at: Spot;
  facing: Facing;
}

/** A playing pair in its cell: the object on the cell's floor in the middle, a pet either side of it, both facing it. */
export function pairIn(cell: Spot): { box: Spot; pets: readonly [Placed, Placed] } {
  const box = { x: cell.x + (CELL.width - BOX) / 2, y: cell.y + CELL.height - BOX };
  const y = cell.y + CELL.height - PET;
  return {
    box,
    pets: [
      { at: { x: box.x - PET + PAIR_TUCK, y }, facing: 'right' },
      { at: { x: box.x + BOX - PAIR_TUCK, y }, facing: 'left' },
    ],
  };
}

/** A package's top-left in its cell, centred on the cell's floor. */
export const packageIn = (cell: Spot): Spot => ({
  x: cell.x + (CELL.width - PACKAGE) / 2,
  y: cell.y + CELL.height - PACKAGE,
});

export interface Walk {
  /** The pet's top-left where it puts its box down. */
  to: Spot;
  /** The top-left of the box it brought. */
  box: Spot;
}

/**
 * Where a carrying pet walking from its area's centre `from` to the next one's, `next`, puts its box down: just outside
 * the next area's circle, facing this one. The task in its area's first slot piles its boxes on the line between the two
 * centres; the others' piles sit round the circle either side in turn, so no two piles stack. Every spot is in its own
 * area's frame, whose origin is that area's circle's top-left. Null when the two areas sit on each other.
 */
export function walkOf(from: Spot, next: Spot, slot = 0): Walk | null {
  const across = next.x - from.x;
  const down = next.y - from.y;
  const apart = Math.hypot(across, down);
  if (apart < 1) return null;
  const turn = Math.ceil(slot / 2) * (slot % 2 === 1 ? 1 : -1) * PILE_TURN;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const unit = { x: (across * cos - down * sin) / apart, y: (across * sin + down * cos) / apart };
  const centre = { x: RADIUS + across, y: RADIUS + down };
  const back = (by: number): Spot => ({ x: centre.x - unit.x * by, y: centre.y - unit.y * by });
  const boxAt = back(RADIUS + DROP_GAP + BOX / 2);
  const petAt = back(RADIUS + DROP_GAP + BOX + PET / 2 - 8);
  return {
    to: { x: petAt.x - PET / 2, y: petAt.y - PET / 2 },
    box: { x: boxAt.x - BOX / 2, y: boxAt.y - BOX / 2 },
  };
}

/**
 * Where pet `index` of a carrying crew turns back at each end of its trips: by its task's object at home, and by the box
 * it leaves at `walk`'s end. The crew stands side by side across its way, the first pet in the middle.
 */
export function crewEnds(home: Spot, walk: Walk, index: number): { from: Spot; to: Spot } {
  const across = { x: walk.to.x - home.x, y: walk.to.y - home.y };
  const apart = Math.hypot(across.x, across.y) || 1;
  const side = [0, -1, 1][index % 3]! * CREW_SPREAD;
  const shift = { x: (-across.y / apart) * side, y: (across.x / apart) * side };
  return {
    from: { x: home.x + shift.x, y: home.y + shift.y },
    to: { x: walk.to.x + shift.x, y: walk.to.y + shift.y },
  };
}
