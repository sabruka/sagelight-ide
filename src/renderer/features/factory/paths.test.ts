import { describe, expect, it } from 'vitest';
import { curveOf, headingOn, lengthOf, pointOn, seedOf, type Bounds, type Curve } from './paths';

const FLOOR: Bounds = { left: 0, top: 0, right: 1178, bottom: 654 };
const FROM = { x: 120, y: 90 };
const TO = { x: 520, y: 140 };

/** Fifty-one points along the curve, its ends included. */
const along = (curve: Curve) => Array.from({ length: 51 }, (_, step) => pointOn(curve, step / 50));

/** How far a point is from the straight line through FROM and TO. */
const offLine = ({ x, y }: { x: number; y: number }) =>
  Math.abs((TO.x - FROM.x) * (FROM.y - y) - (FROM.x - x) * (TO.y - FROM.y)) / Math.hypot(TO.x - FROM.x, TO.y - FROM.y);

describe('curveOf', () => {
  it('starts and ends where it is asked to', () => {
    const curve = curveOf(FROM, TO, 7, FLOOR);

    expect(pointOn(curve, 0)).toEqual(FROM);
    expect(pointOn(curve, 1)).toEqual(TO);
  });

  it('bows off the straight line rather than following it', () => {
    for (let seed = 0; seed < 50; seed += 1) {
      const furthest = Math.max(...along(curveOf(FROM, TO, seed, FLOOR)).map(offLine));
      expect(furthest).toBeGreaterThan(20);
      expect(lengthOf(curveOf(FROM, TO, seed, FLOOR))).toBeGreaterThan(Math.hypot(TO.x - FROM.x, TO.y - FROM.y));
    }
  });

  it('draws the same curve for the same seed, and a different one for the next trip', () => {
    expect(curveOf(FROM, TO, seedOf('PLAT-1', 0, 3), FLOOR)).toEqual(curveOf(FROM, TO, seedOf('PLAT-1', 0, 3), FLOOR));
    expect(curveOf(FROM, TO, seedOf('PLAT-1', 0, 3), FLOOR)).not.toEqual(
      curveOf(FROM, TO, seedOf('PLAT-1', 0, 4), FLOOR),
    );
    expect(curveOf(FROM, TO, seedOf('PLAT-1', 0, 3), FLOOR)).not.toEqual(
      curveOf(FROM, TO, seedOf('PLAT-1', 1, 3), FLOOR),
    );
  });

  it('bows to either side over many trips', () => {
    const sides = new Set(
      Array.from({ length: 40 }, (_, trip) => {
        const middle = pointOn(curveOf(FROM, TO, seedOf('PLAT-1', 0, trip), FLOOR), 0.5);
        return Math.sign((TO.x - FROM.x) * (middle.y - FROM.y) - (TO.y - FROM.y) * (middle.x - FROM.x));
      }),
    );
    expect(sides).toEqual(new Set([-1, 1]));
  });

  it('stays on the floor, even between areas at its edges', () => {
    const ends = [
      [
        { x: 2, y: 4 },
        { x: 600, y: 2 },
      ],
      [
        { x: 1170, y: 10 },
        { x: 1176, y: 640 },
      ],
      [
        { x: 10, y: 650 },
        { x: 1100, y: 600 },
      ],
    ] as const;
    for (const [from, to] of ends) {
      for (let seed = 0; seed < 200; seed += 1) {
        for (const { x, y } of along(curveOf(from, to, seed, FLOOR))) {
          expect(x).toBeGreaterThanOrEqual(FLOOR.left);
          expect(x).toBeLessThanOrEqual(FLOOR.right);
          expect(y).toBeGreaterThanOrEqual(FLOOR.top);
          expect(y).toBeLessThanOrEqual(FLOOR.bottom);
        }
      }
    }
  });
});

describe('headingOn', () => {
  it('heads from the start towards the end', () => {
    const curve = curveOf(FROM, TO, 11, FLOOR);
    const step = 1e-4;
    for (const t of [0.1, 0.5, 0.9]) {
      const [before, after] = [pointOn(curve, t - step), pointOn(curve, t + step)];
      const heading = headingOn(curve, t);
      expect(heading.x).toBeCloseTo((after.x - before.x) / (2 * step), 0);
      expect(heading.y).toBeCloseTo((after.y - before.y) / (2 * step), 0);
    }
  });
});
