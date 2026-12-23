import { describe, expect, it } from 'vitest';
import { DEFAULT_FACTORY_LAYOUT, FACTORY_STEPS, type FactoryLayout, type FactoryStep } from '@shared/factory';
import { MARGIN, MAX_RADIUS, RADIUS } from './fit';
import {
  BOX,
  centreOf,
  LABEL,
  largestOn,
  partsOf,
  PET,
  planFloor,
  pointAt,
  restOf,
  sizeOf,
  walkOf,
  type AreaPlan,
  type Rest,
  type Size,
  type Spot,
} from './layout';
import type { Crew, FactoryScene, FactoryTask, WorkerActivity } from './scene';

/** The Factory's floor in a 1280 × 820 window: the window less the top bar, the page header and the floor's margins. */
const SMALL: Size = { width: 1232, height: 708 };
const LARGE: Size = { width: 1872, height: 968 };
/** The floor in a 960 × 640 window, and in the smallest window the app opens, 900 × 600. */
const MEDIUM: Size = { width: 912, height: 528 };
const TINY: Size = { width: 852, height: 488 };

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
    ['a smaller window', MEDIUM],
    ['the smallest window', TINY],
  ])(
    'spreads the areas out at %s: no circle or name touches another, even with every circle at its largest',
    (_label, size) => {
      const largest = largestOn(size);
      const centres = FACTORY_STEPS.map((step) => centreOf(DEFAULT_FACTORY_LAYOUT[step], size, largest));
      for (const [index, one] of centres.entries()) {
        for (const other of centres.slice(index + 1)) {
          // The name hangs under the circle, so the room an area takes is a little taller than it is wide.
          expect(Math.hypot(one.x - other.x, one.y - other.y)).toBeGreaterThan(2 * largest + LABEL.gap + LABEL.height);
        }
      }
    },
  );

  it('lets the circles grow their most in a 1280 × 820 window, less in a smaller one, and not at all in the smallest', () => {
    expect(largestOn(SMALL)).toBe(MAX_RADIUS);
    expect(largestOn(MEDIUM)).toBeGreaterThan(RADIUS);
    expect(largestOn(MEDIUM)).toBeLessThan(MAX_RADIUS);
    expect(largestOn(TINY)).toBe(RADIUS);
  });

  it('walks round a loop rather than along a row', () => {
    const centres = FACTORY_STEPS.map((step) => centreOf(DEFAULT_FACTORY_LAYOUT[step], SMALL));
    const tops = centres.map((centre) => centre.y);
    expect(Math.max(...tops) - Math.min(...tops)).toBeGreaterThan(2 * RADIUS);
  });
});

/** A box on the floor, or in a circle, in pixels. */
interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const square = ({ x, y }: Spot, size: number): Box => ({ left: x, top: y, right: x + size, bottom: y + size });
const room = ({ x, y }: Spot, { width, height }: Size, scale: number): Box => ({
  left: x,
  top: y,
  right: x + width * scale,
  bottom: y + height * scale,
});
const overlaps = (one: Box, other: Box): boolean =>
  Math.min(one.right, other.right) - Math.max(one.left, other.left) > 1e-9 &&
  Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top) > 1e-9;

/** Every box a task's things take at rest, drawn at `scale`. */
const boxesOf = (parts: ReturnType<typeof partsOf>, scale: number): Box[] => [
  square(parts.object.at, parts.object.size),
  ...parts.pets.map(({ at }) => square(at, PET * scale)),
];

const RESTS: Rest[] = [
  { kind: 'package' },
  { kind: 'pair' },
  { kind: 'crew', crew: 1 },
  { kind: 'crew', crew: 2 },
  { kind: 'crew', crew: 3 },
];

describe('partsOf', () => {
  it("puts a pair's object between its pets, all on one floor, each pet facing it", () => {
    const { object, pets } = partsOf({ kind: 'pair' }, { x: 16, y: 42 }, 1);
    const [left, right] = pets;
    expect(left!.at.x + PET / 2).toBeLessThan(object.at.x);
    expect(right!.at.x + PET / 2).toBeGreaterThan(object.at.x + BOX);
    expect(left!.at.x + PET).toBeGreaterThan(object.at.x);
    expect(right!.at.x).toBeLessThan(object.at.x + BOX);
    for (const pet of pets) expect(pet.at.y + PET).toBe(object.at.y + BOX);
    expect(left!.facing).toBe('right');
    expect(right!.facing).toBe('left');
  });

  it('stands a crew in a row by its object, the first next to it and the rest behind, on either side', () => {
    const crew: Rest = { kind: 'crew', crew: 3 };
    const right = partsOf(crew, { x: 0, y: 0 }, 1, 'right');
    const xs = right.pets.map(({ at }) => at.x);
    expect(xs[0]).toBeGreaterThan(xs[1]!);
    expect(xs[1]).toBeGreaterThan(xs[2]!);
    expect(right.object.at.x).toBeLessThan(xs[0]! + PET);
    expect(right.object.at.x).toBeGreaterThan(xs[0]!);
    for (const pet of right.pets)
      expect(pet).toMatchObject({ at: { y: right.object.at.y + BOX - PET }, facing: 'right' });

    const left = partsOf(crew, { x: 0, y: 0 }, 1, 'left');
    expect(left.object.at.x).toBeLessThan(left.pets[0]!.at.x);
    expect(left.pets[0]!.at.x).toBeLessThan(left.pets[2]!.at.x);
    expect(left.pets[0]!.facing).toBe('left');
  });

  it('keeps every thing a task shows inside the room it takes, at any size and on either side', () => {
    const at = { x: 30, y: 40 };
    for (const rest of RESTS) {
      for (const scale of [1, 0.8, 0.6]) {
        for (const side of ['left', 'right'] as const) {
          const bounds = room(at, sizeOf(rest), scale);
          for (const box of boxesOf(partsOf(rest, at, scale, side), scale)) {
            expect(box.left).toBeGreaterThanOrEqual(bounds.left - 1e-9);
            expect(box.top).toBeGreaterThanOrEqual(bounds.top - 1e-9);
            expect(box.right).toBeLessThanOrEqual(bounds.right + 1e-9);
            expect(box.bottom).toBeLessThanOrEqual(bounds.bottom + 1e-9);
          }
        }
      }
    }
  });
});

let made = 0;
/** A task at `step`: a package with no worker, a pair playing, else a crew of `crew`. */
function taskOf(step: FactoryStep, worker: WorkerActivity | null, crew?: Crew): FactoryTask {
  made += 1;
  return {
    key: `PLAT-${made}`,
    name: `PLAT-${made}`,
    title: 'A task',
    status: null,
    step,
    hue: 0,
    worker,
    crew: crew ?? (worker === null ? 0 : worker === 'playing' ? 2 : 1),
    object: 'box',
    carried: worker === 'carrying' ? 'shiny-box' : null,
    members: [],
  };
}

const sceneOf = (tasks: Partial<Record<FactoryStep, FactoryTask[]>>): FactoryScene => ({
  awaiting: [],
  development: [],
  review: [],
  qa: [],
  shipped: [],
  ...tasks,
});

/** `count` tasks at `step`, every kind in turn: idle, playing, carrying (crews of 1 to 3), waiting. */
const busy = (step: FactoryStep, count: number): FactoryTask[] =>
  Array.from({ length: count }, (_, index) => {
    const turn = index % 6;
    if (turn === 1) return taskOf(step, 'playing');
    if (turn >= 2 && turn <= 4) return taskOf(step, 'carrying', (turn - 1) as Crew);
    return taskOf(step, turn === 5 ? 'waiting-on-others' : 'idle');
  });

/** The default layout, and one with In Review dragged down and left of In Development, so its crews walk the other way. */
const LAYOUTS: Record<string, FactoryLayout> = {
  default: DEFAULT_FACTORY_LAYOUT,
  dragged: { ...DEFAULT_FACTORY_LAYOUT, review: { x: 0.2, y: 0.6 } },
};

/** Every resting box and every crew's two ends, on the floor, with the area each must sit inside. */
function* everything(scene: FactoryScene, plans: Record<FactoryStep, AreaPlan>) {
  for (const [index, step] of FACTORY_STEPS.entries()) {
    const plan = plans[step];
    const origin = { x: plan.centre.x - plan.radius, y: plan.centre.y - plan.radius };
    const onFloor = ({ x, y }: Spot) => ({ x: origin.x + x, y: origin.y + y });
    for (const [slotIndex, slot] of plan.slots.entries()) {
      const task = scene[step][slotIndex]!;
      const rest = restOf(task);
      const home = onFloor(slot.at);
      for (const box of boxesOf(partsOf(rest, home, plan.scale), plan.scale)) yield { task, box, in: plan };
      if (!slot.pile) continue;
      const next = plans[FACTORY_STEPS[index + 1]!];
      const walk = walkOf(rest, home, plan.scale, slot.pile);
      yield { task, box: square(walk.pile.at, walk.pile.size), in: next };
      for (const { from, to } of walk.ends) {
        yield { task, box: square(from, walk.size), in: plan };
        yield { task, box: square(to, walk.size), in: next };
      }
    }
    if (plan.more) yield { task: null, box: square(onFloor(plan.more), 50 * plan.scale), in: plan };
  }
}

const insideOf = (plan: AreaPlan, box: Box): boolean =>
  [box.left, box.right].every((x) =>
    [box.top, box.bottom].every((y) => Math.hypot(x - plan.centre.x, y - plan.centre.y) <= plan.radius - MARGIN + 1e-9),
  );

describe('planFloor', () => {
  it('keeps everything at rest, and both ends of every crew, inside its circle, however busy and wherever the areas are', () => {
    for (const [name, layout] of Object.entries(LAYOUTS)) {
      for (const size of [SMALL, LARGE, MEDIUM, TINY]) {
        for (let count = 0; count <= 40; count += 3) {
          const scene = sceneOf({ development: busy('development', count), review: busy('review', count % 7) });
          const plans = planFloor(scene, layout, size);
          for (const { task, box, in: plan } of everything(scene, plans)) {
            expect(insideOf(plan, box), `${count} in ${name}: ${task?.key ?? 'more'}`).toBe(true);
          }
        }
      }
    }
  });

  it('gives every carrying crew a pile in the next area, clear of what is there already', () => {
    const scene = sceneOf({ development: busy('development', 12), review: busy('review', 6) });
    const plans = planFloor(scene, DEFAULT_FACTORY_LAYOUT, SMALL);
    const review = plans.review;
    const origin = { x: review.centre.x - review.radius, y: review.centre.y - review.radius };
    const rooms = review.slots.map((slot, index) =>
      room({ x: origin.x + slot.at.x, y: origin.y + slot.at.y }, sizeOf(restOf(scene.review[index]!)), review.scale),
    );
    const crews = scene.development.flatMap((task, index) =>
      task.worker === 'carrying' ? [{ task, pile: plans.development.slots[index]!.pile }] : [],
    );
    expect(crews).toHaveLength(6);
    const piles = crews.map(({ task, pile }) => {
      expect(pile).not.toBeNull();
      return room(pile!.at, sizeOf(restOf(task)), pile!.scale);
    });
    for (const [index, piled] of piles.entries()) {
      for (const other of [...rooms, ...piles.slice(index + 1)]) expect(overlaps(piled, other)).toBe(false);
    }
  });

  it('piles loads at the top or bottom of the next circle, whichever faces where they come from, the crew on that side', () => {
    for (const [name, layout] of Object.entries(LAYOUTS)) {
      const scene = sceneOf({ development: busy('development', 4), review: busy('review', 8) });
      const plans = planFloor(scene, layout, SMALL);
      const [from, to] = [plans.development.centre, plans.review.centre];
      const piles = plans.development.slots.flatMap(({ pile }) => (pile ? [pile] : []));
      expect(piles, name).toHaveLength(2);
      for (const pile of piles) {
        expect(pile.side, name).toBe(from.x < to.x ? 'right' : 'left');
        expect(Math.sign(pile.at.y + (PET * pile.scale) / 2 - to.y), name).toBe(Math.sign(from.y - to.y));
      }
    }
  });

  it('grows a busy circle, then draws its things smaller, then counts the rest behind a chip', () => {
    const plansOf = (count: number) =>
      planFloor(sceneOf({ development: busy('development', count) }), DEFAULT_FACTORY_LAYOUT, LARGE).development;
    expect(plansOf(2)).toMatchObject({ radius: RADIUS, scale: 1, more: null });
    expect(plansOf(6).radius).toBeGreaterThan(RADIUS);
    expect(plansOf(6).scale).toBe(1);
    expect(plansOf(16)).toMatchObject({ radius: MAX_RADIUS, more: null });
    expect(plansOf(16).scale).toBeLessThan(1);
    const crowded = plansOf(40);
    expect(crowded.slots.length).toBeLessThan(40);
    expect(crowded.more).not.toBeNull();
  });

  it('keeps each circle on the floor, however large it grows', () => {
    const plans = planFloor(sceneOf({ shipped: busy('shipped', 30) }), DEFAULT_FACTORY_LAYOUT, SMALL);
    const { centre, radius } = plans.shipped;
    expect(radius).toBe(MAX_RADIUS);
    expect(centre.y + radius + LABEL.gap + LABEL.height).toBeLessThanOrEqual(SMALL.height);
  });
});

describe('walkOf', () => {
  const pile = { at: { x: 600, y: 300 }, scale: 0.6, side: 'right' as const };
  const walk = walkOf({ kind: 'crew', crew: 3 }, { x: 100, y: 100 }, 1, pile);

  it('walks a crew, and draws its pile, at the smaller of its two sizes', () => {
    expect(walk.size).toBeCloseTo(PET * 0.6);
    expect(walk.ends).toHaveLength(3);
    expect(walk.pile.size).toBeCloseTo(BOX * 0.6);
    const into = walkOf({ kind: 'crew', crew: 1 }, { x: 100, y: 100 }, 0.6, { ...pile, scale: 1 });
    expect(into.size).toBeCloseTo(PET * 0.6);
    expect(into.pile.size).toBeCloseTo(BOX * 0.6);
  });

  it('stands each pet on the floor of the pet drawn at each end, centred on it', () => {
    const home = partsOf({ kind: 'crew', crew: 3 }, { x: 100, y: 100 }, 1).pets;
    const there = partsOf({ kind: 'crew', crew: 3 }, pile.at, pile.scale, pile.side).pets;
    for (const [index, { from, to }] of walk.ends.entries()) {
      expect(from.y + walk.size).toBeCloseTo(home[index]!.at.y + PET);
      expect(from.x + walk.size / 2).toBeCloseTo(home[index]!.at.x + PET / 2);
      expect(to.y + walk.size).toBeCloseTo(there[index]!.at.y + PET * pile.scale);
      expect(to.x + walk.size / 2).toBeCloseTo(there[index]!.at.x + (PET * pile.scale) / 2);
    }
  });
});
