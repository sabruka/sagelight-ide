// Where things stand on the Factory's floor, in pixels: each area from the layout's fractions and the floor's size, each
// task's spot in its area, and the path a carrying pet walks to the next area. Pure, so the geometry is tested without
// the view.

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
export const boxBeside = (pet: Spot): Spot => ({ x: pet.x + PET - 8, y: pet.y + PET - BOX });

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
  /** The way it faces on the way there; it faces the other way coming back. */
  facing: 'left' | 'right';
  /** How far it walks each way. */
  distance: number;
}

/**
 * A carrying pet's walk from where it stands (`pet`, its top-left in its own area) straight to the next area's circle,
 * where it leaves a box just outside, on the line between the two centres. Every spot is in its own area's frame,
 * whose origin is that area's circle's top-left. Null when the two areas sit on each other.
 */
export function walkOf(from: Spot, next: Spot, pet: Spot): Walk | null {
  const across = next.x - from.x;
  const down = next.y - from.y;
  const apart = Math.hypot(across, down);
  if (apart < 1) return null;
  const unit = { x: across / apart, y: down / apart };
  const centre = { x: RADIUS + across, y: RADIUS + down };
  const back = (by: number): Spot => ({ x: centre.x - unit.x * by, y: centre.y - unit.y * by });
  const boxAt = back(RADIUS + DROP_GAP + BOX / 2);
  const petAt = back(RADIUS + DROP_GAP + BOX + PET / 2 - 8);
  const to = { x: petAt.x - PET / 2, y: petAt.y - PET / 2 };
  return {
    to,
    box: { x: boxAt.x - BOX / 2, y: boxAt.y - BOX / 2 },
    facing: to.x >= pet.x ? 'right' : 'left',
    distance: Math.hypot(to.x - pet.x, to.y - pet.y),
  };
}
