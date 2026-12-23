// Fitting an area's things into its circle: boxes in rows, centred, each row as wide as the circle allows. The circle
// grows to hold them all at full size, up to its largest; past that, everything is drawn smaller, down to a floor.
// Pure, so the promise (every box inside the circle, clear of its edge, and no two overlapping) is tested without the
// view.

import type { Size, Spot } from './layout';

/** An area's circle at its smallest, and at its largest: as large as the default layout has room for at 1280 × 820. */
export const RADIUS = 100;
export const MAX_RADIUS = 150;
/** How far inside its circle's edge every box stays. */
export const MARGIN = 6;
/** The smallest things are drawn, as a share of their full size. */
export const SMALLEST = 0.6;
/** How far apart boxes stand in a row, and rows stand, at full size. */
const GAP = 2;
const ROW_GAP = 2;

/** Boxes placed round a centre. */
interface Packing {
  /** Each box's top-left, from the centre. */
  at: Spot[];
  /** How far from the centre the furthest corner of any box is. */
  reach: number;
}

/**
 * The boxes in rows, in the order given: each row centred and as tall as the tallest box, each box standing on its
 * row's floor, the rows centred top to bottom. Each number of rows splits the boxes so its widest row reaches least far
 * from the centre. The fewest rows that keep within `within` win; when none do, the split that reaches least far.
 */
export function pack(sizes: readonly Size[], within: number): Packing {
  if (sizes.length === 0) return { at: [], reach: 0 };
  const height = Math.max(...sizes.map((size) => size.height));
  const sums = [0];
  for (const size of sizes) sums.push(sums.at(-1)! + size.width);
  const widthOf = (from: number, to: number) => sums[to]! - sums[from]! + GAP * (to - from - 1);
  let best: Packing | null = null;
  for (let rows = 1; rows <= sizes.length; rows += 1) {
    const tall = rows * height + (rows - 1) * ROW_GAP;
    // The outer rows' floors alone reach this far, and more rows only reach further.
    if (best && tall / 2 >= best.reach) break;
    const packing = packRows(sizes, rows, height, tall, widthOf);
    if (packing.reach <= within) return packing;
    if (!best || packing.reach < best.reach) best = packing;
  }
  return best!;
}

/** The boxes in `rows` rows, none empty, split where the furthest row's corner is nearest the centre. */
function packRows(
  sizes: readonly Size[],
  rows: number,
  height: number,
  tall: number,
  widthOf: (from: number, to: number) => number,
): Packing {
  const count = sizes.length;
  const topOf = (row: number) => -tall / 2 + row * (height + ROW_GAP);
  const reachOf = (row: number, from: number, to: number) =>
    Math.hypot(widthOf(from, to) / 2, Math.max(Math.abs(topOf(row)), Math.abs(topOf(row) + height)));
  // least[row][end]: how far the furthest corner reaches with the first `end` boxes in rows 0 to `row`;
  // start[row][end]: where that row's boxes start.
  const least = Array.from({ length: rows }, () => new Array<number>(count + 1).fill(Infinity));
  const start = Array.from({ length: rows }, () => new Array<number>(count + 1).fill(0));
  for (let end = 1; end <= count; end += 1) least[0]![end] = reachOf(0, 0, end);
  for (let row = 1; row < rows; row += 1) {
    for (let end = row + 1; end <= count; end += 1) {
      for (let from = row; from < end; from += 1) {
        const reach = Math.max(least[row - 1]![from]!, reachOf(row, from, end));
        if (reach < least[row]![end]!) {
          least[row]![end] = reach;
          start[row]![end] = from;
        }
      }
    }
  }
  const at: Spot[] = new Array<Spot>(count);
  for (let row = rows - 1, end = count; row >= 0; row -= 1) {
    const from = start[row]![end]!;
    let x = -widthOf(from, end) / 2;
    for (let index = from; index < end; index += 1) {
      const { width, height: own } = sizes[index]!;
      at[index] = { x, y: topOf(row) + height - own };
      x += width + GAP;
    }
    end = from;
  }
  return { at, reach: least[rows - 1]![count]! };
}

/** An area's circle and its things in it. */
export interface Fit {
  /** The circle's radius: RADIUS, or more, up to the largest it may grow, when its things need room at full size. */
  radius: number;
  /** How big its things are drawn: 1, or less, down to SMALLEST, once the circle is at its largest. */
  scale: number;
  /** How tall each row is, as drawn. */
  row: number;
  /** Each box's top-left, as drawn, from the circle's top-left. */
  slots: Spot[];
}

/**
 * The circle that holds boxes of these sizes, and where each stands in it: at full size in the smallest circle that
 * holds them, from RADIUS up to `largest`, else drawn as large as fits in the largest. Every box, as drawn, keeps
 * MARGIN inside the circle. Null when they do not fit even at SMALLEST.
 */
export function fit(sizes: readonly Size[], largest = MAX_RADIUS): Fit | null {
  const { at, reach } = pack(sizes, RADIUS - MARGIN);
  const scale = Math.min(1, (largest - MARGIN) / reach);
  if (scale < SMALLEST) return null;
  const radius = scale < 1 ? largest : Math.max(RADIUS, reach + MARGIN);
  const row = scale * Math.max(0, ...sizes.map((size) => size.height));
  return { radius, scale, row, slots: at.map(({ x, y }) => ({ x: radius + x * scale, y: radius + y * scale })) };
}
