import { describe, expect, it } from 'vitest';
import { fit, MARGIN, MAX_RADIUS, RADIUS, SMALLEST, type Fit } from './fit';
import { MORE, sizeOf, type Size } from './layout';

/** What an area holds at rest: a pet by its object, a crew of three by it, a playing pair, and a package. */
const PET = sizeOf({ kind: 'crew', crew: 1 });
const CREW = sizeOf({ kind: 'crew', crew: 3 });
const PAIR = sizeOf({ kind: 'pair' });
const PACKAGE = sizeOf({ kind: 'package' });

/** Sizes from a seed, the same each run: widths 20 to 130 and heights 20 to 60 (mulberry32). */
function randomSizes(count: number, seed: number): Size[] {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  return Array.from({ length: count }, () => ({ width: 20 + next() * 110, height: 20 + next() * 40 }));
}

const MIXES: Record<string, (count: number) => Size[]> = {
  pets: (count) => Array.from({ length: count }, () => PET),
  crews: (count) => Array.from({ length: count }, () => CREW),
  pairs: (count) => Array.from({ length: count }, () => PAIR),
  packages: (count) => Array.from({ length: count }, () => PACKAGE),
  'a busy area': (count) => Array.from({ length: count }, (_, index) => [PET, PAIR, PACKAGE, CREW, MORE][index % 5]!),
  'random sizes': (count) => randomSizes(count, count * 31 + 7),
};

/** Each box as drawn, from the circle's centre. */
const boxesOf = ({ radius, scale, slots }: Fit, sizes: readonly Size[]) =>
  slots.map(({ x, y }, index) => ({
    left: x - radius,
    top: y - radius,
    right: x - radius + sizes[index]!.width * scale,
    bottom: y - radius + sizes[index]!.height * scale,
  }));

/** Every mix, 0 to 40 of it, in circles up to each largest radius, with what fit makes of it. */
function* everyFit() {
  for (const [mix, sizesOf] of Object.entries(MIXES)) {
    for (const largest of [RADIUS, 120, MAX_RADIUS, 180, 240]) {
      for (let count = 0; count <= 40; count += 1) {
        const sizes = sizesOf(count);
        yield { label: `${count} ${mix} within ${largest}`, sizes, largest, fitted: fit(sizes, largest) };
      }
    }
  }
}

describe('fit', () => {
  it('keeps every box inside its circle, clear of the edge by the margin', () => {
    for (const { label, sizes, fitted } of everyFit()) {
      if (!fitted) continue;
      for (const box of boxesOf(fitted, sizes)) {
        for (const x of [box.left, box.right]) {
          for (const y of [box.top, box.bottom]) {
            expect(Math.hypot(x, y), label).toBeLessThanOrEqual(fitted.radius - MARGIN + 1e-9);
          }
        }
      }
    }
  });

  it('never lets two boxes overlap', () => {
    for (const { label, sizes, fitted } of everyFit()) {
      if (!fitted) continue;
      const boxes = boxesOf(fitted, sizes);
      for (const [index, one] of boxes.entries()) {
        for (const other of boxes.slice(index + 1)) {
          const across = Math.min(one.right, other.right) - Math.max(one.left, other.left);
          const down = Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top);
          expect(across <= 1e-9 || down <= 1e-9, label).toBe(true);
        }
      }
    }
  });

  it('grows the circle before it draws anything smaller, and never past the largest or below the smallest size', () => {
    for (const { label, largest, fitted } of everyFit()) {
      if (!fitted) continue;
      expect(fitted.radius, label).toBeGreaterThanOrEqual(RADIUS);
      expect(fitted.radius, label).toBeLessThanOrEqual(largest);
      expect(fitted.scale, label).toBeGreaterThanOrEqual(SMALLEST);
      expect(fitted.scale, label).toBeLessThanOrEqual(1);
      if (fitted.scale < 1) expect(fitted.radius, label).toBe(largest);
    }
  });

  it('stands every box in a row on the same floor, and reads in the order given', () => {
    for (const { label, sizes, fitted } of everyFit()) {
      if (!fitted) continue;
      const boxes = boxesOf(fitted, sizes);
      for (const [index, box] of boxes.entries()) {
        const next = boxes[index + 1];
        if (!next) continue;
        // The next box stands on the same floor, to the right, or on a lower floor.
        if (Math.abs(next.bottom - box.bottom) < 1e-9) expect(next.left, label).toBeGreaterThan(box.left);
        else expect(next.bottom, label).toBeGreaterThan(box.bottom);
      }
    }
  });

  it('holds a pet and its object, or two, at full size in the smallest circle, side by side', () => {
    expect(fit([PET])).toMatchObject({ radius: RADIUS, scale: 1 });
    const two = fit([PET, PET])!;
    expect(two).toMatchObject({ radius: RADIUS, scale: 1 });
    expect(two.slots[0]!.y).toBe(two.slots[1]!.y);
  });

  it('holds a busy area: twelve pets at full size in a larger circle, and thirty drawn smaller in the largest', () => {
    const twelve = fit(MIXES.pets!(12), 180)!;
    expect(twelve.scale).toBe(1);
    expect(twelve.radius).toBeGreaterThan(RADIUS);
    const thirty = fit(MIXES.pets!(30))!;
    expect(thirty.radius).toBe(MAX_RADIUS);
    expect(thirty.scale).toBeLessThan(1);
  });

  it('gives up only on more than fits at the smallest size', () => {
    expect(fit(MIXES.pets!(30))).not.toBeNull();
    expect(fit(MIXES.pets!(60))).toBeNull();
    expect(fit([])).toEqual({ radius: RADIUS, scale: 1, row: 0, slots: [] });
  });
});
