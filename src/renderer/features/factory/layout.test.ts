import { describe, expect, it } from 'vitest';
import { DEFAULT_FACTORY_LAYOUT, FACTORY_STEPS } from '@shared/factory';
import {
  BOX,
  CELL,
  centreOf,
  cellsOf,
  crewEnds,
  LABEL,
  pairIn,
  PET,
  pointAt,
  RADIUS,
  walkOf,
  type Size,
} from './layout';

/** The Factory's floor in a 1280 × 820 window: the window less the top bar, the page header and the floor's margins. */
const SMALL: Size = { width: 1232, height: 708 };
const LARGE: Size = { width: 1872, height: 968 };

describe('centreOf', () => {
  it("puts an area's centre at its fractions of the floor", () => {
    expect(centreOf({ x: 0.5, y: 0.5 }, SMALL)).toEqual({ x: 616, y: 354 });
  });

  it('keeps the circle and the name under it on the floor, whatever the fractions say', () => {
    expect(centreOf({ x: 0, y: 0 }, SMALL)).toEqual({ x: RADIUS, y: RADIUS });
    expect(centreOf({ x: 1, y: 1 }, SMALL)).toEqual({
      x: SMALL.width - RADIUS,
      y: SMALL.height - RADIUS - LABEL.gap - LABEL.height,
    });
  });
});

describe('pointAt', () => {
  it('turns where an area was dropped into fractions of the floor, which put it back there', () => {
    const centre = centreOf(pointAt({ x: 300, y: 250 }, SMALL), SMALL);
    expect(centre.x).toBeCloseTo(300);
    expect(centre.y).toBeCloseTo(250);
  });

  it('keeps an area dragged off the floor on it, at the edge', () => {
    expect(centreOf(pointAt({ x: -400, y: 5000 }, SMALL), SMALL)).toEqual(centreOf({ x: 0, y: 1 }, SMALL));
  });

  it('stays between 0 and 1 on a floor too small for a circle', () => {
    const point = pointAt({ x: 50, y: 50 }, { width: 120, height: 90 });
    expect(point.x).toBeLessThanOrEqual(1);
    expect(point.y).toBeLessThanOrEqual(1);
  });
});

describe('the default layout', () => {
  it.each([
    ['1280 × 820', SMALL],
    ['larger', LARGE],
  ])('spreads the areas out at %s: no circle or name touches another', (_label, size) => {
    const centres = FACTORY_STEPS.map((step) => centreOf(DEFAULT_FACTORY_LAYOUT[step], size));
    for (const [index, one] of centres.entries()) {
      for (const other of centres.slice(index + 1)) {
        // The name hangs under the circle, so the room an area takes is a little taller than it is wide.
        expect(Math.hypot(one.x - other.x, one.y - other.y)).toBeGreaterThan(2 * RADIUS + LABEL.gap + LABEL.height);
      }
    }
  });

  it('walks round a loop rather than along a row', () => {
    const centres = FACTORY_STEPS.map((step) => centreOf(DEFAULT_FACTORY_LAYOUT[step], SMALL));
    const tops = centres.map((centre) => centre.y);
    expect(Math.max(...tops) - Math.min(...tops)).toBeGreaterThan(2 * RADIUS);
  });
});

describe('cellsOf', () => {
  it('centres tasks in the circle, two to a row', () => {
    expect(cellsOf(1)).toEqual([{ x: RADIUS - CELL.width / 2, y: RADIUS - CELL.height / 2 }]);
    const three = cellsOf(3);
    expect(three.map((cell) => cell.y)).toEqual([RADIUS - CELL.height, RADIUS - CELL.height, RADIUS]);
    expect(three[2]!.x).toBe(RADIUS - CELL.width / 2);
  });
});

describe('walkOf', () => {
  it('leaves the box just outside the next circle, on the line between the two centres, and stops before it', () => {
    const walk = walkOf({ x: 200, y: 200 }, { x: 600, y: 200 })!;
    // The next area's circle starts at RADIUS + 400 - RADIUS from this circle's left edge.
    const nextLeft = 400;
    expect(walk.box.x + BOX).toBeLessThanOrEqual(nextLeft);
    expect(walk.box.x + BOX).toBeGreaterThan(nextLeft - 20);
    expect(walk.box.y + BOX / 2).toBe(RADIUS);
    expect(walk.to.x + PET).toBeLessThanOrEqual(walk.box.x + 10);
  });

  it('walks diagonally to an area below and to the left', () => {
    const walk = walkOf({ x: 900, y: 200 }, { x: 500, y: 600 })!;
    expect(walk.to.x).toBeLessThan(0);
    expect(walk.to.y).toBeGreaterThan(2 * RADIUS);
  });

  it("piles each task's boxes round the next circle by its slot, so no two piles stack", () => {
    const piles = [0, 1, 2, 3].map((slot) => walkOf({ x: 200, y: 200 }, { x: 600, y: 200 }, slot)!.box);
    const nextCentre = { x: RADIUS + 400, y: RADIUS };
    const reach = (box: { x: number; y: number }) =>
      Math.hypot(box.x + BOX / 2 - nextCentre.x, box.y + BOX / 2 - nextCentre.y);
    for (const pile of piles) expect(reach(pile)).toBeCloseTo(reach(piles[0]!));
    for (const [index, pile] of piles.entries()) {
      for (const other of piles.slice(index + 1))
        expect(Math.hypot(pile.x - other.x, pile.y - other.y)).toBeGreaterThan(BOX);
    }
    // The second and third sit either side of the first.
    expect(Math.sign(piles[1]!.y - piles[0]!.y)).toBe(-Math.sign(piles[2]!.y - piles[0]!.y));
  });

  it('walks nowhere when the next area sits on this one', () => {
    expect(walkOf({ x: 300, y: 300 }, { x: 300, y: 300 })).toBeNull();
  });
});

describe('crewEnds', () => {
  const walk = walkOf({ x: 200, y: 200 }, { x: 600, y: 200 })!;
  const home = { x: 60, y: walk.to.y };

  it('sends the first pet from home to where the box goes down', () => {
    expect(crewEnds(home, walk, 0)).toEqual({ from: home, to: walk.to });
  });

  it('stands the others either side of it, across their way, at both ends', () => {
    const [first, second, third] = [0, 1, 2].map((index) => crewEnds(home, walk, index));
    expect(second!.from.x).toBeCloseTo(home.x);
    expect(third!.to.x).toBeCloseTo(walk.to.x);
    expect(second!.from.y).toBeLessThan(first!.from.y);
    expect(third!.from.y).toBeGreaterThan(first!.from.y);
    expect(second!.to.y - walk.to.y).toBeCloseTo(second!.from.y - home.y);
  });
});

describe('pairIn', () => {
  const cell = { x: 16, y: 42 };
  const { box, pets } = pairIn(cell);
  const [left, right] = pets;

  it('puts the object in the middle of the cell, on its floor', () => {
    expect(box.x + BOX / 2).toBe(cell.x + CELL.width / 2);
    expect(box.y + BOX).toBe(cell.y + CELL.height);
  });

  it('stands a pet either side of the object, on the same floor, both facing it', () => {
    expect(left.at.x + PET / 2).toBeLessThan(box.x);
    expect(right.at.x + PET / 2).toBeGreaterThan(box.x + BOX);
    expect(left.at.x + PET).toBeGreaterThan(box.x);
    expect(right.at.x).toBeLessThan(box.x + BOX);
    for (const pet of pets) expect(pet.at.y + PET).toBe(box.y + BOX);
    expect(left.facing).toBe('right');
    expect(right.facing).toBe('left');
  });
});
