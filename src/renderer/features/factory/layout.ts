// Where things stand on the Factory's floor, in pixels: each area from the layout's fractions and the floor's size, the
// room each task takes at rest, where in its area's circle each task and each pile of carried loads sits, and where a
// carrying crew's pets stand at each end of their trips. Pure, so the geometry is tested without the view.

import {
  DEFAULT_FACTORY_LAYOUT,
  FACTORY_STEPS,
  type FactoryLayout,
  type FactoryPoint,
  type FactoryStep,
} from '@shared/factory';
import { fit, MAX_RADIUS, RADIUS, type Fit } from './fit';
import type { FactoryScene, FactoryTask } from './scene';

export interface Size {
  width: number;
  height: number;
}

/** A point in pixels. */
export interface Spot {
  x: number;
  y: number;
}

/** The area's name, under its circle. */
export const LABEL = { gap: 8, height: 24 };
/** A pet, the object it works on, and a task nobody has picked up or that shipped, at full size. */
export const PET = 54;
export const BOX = 30;
export const PACKAGE = 50;
/** The chip that counts an area's tasks with no room in its circle. */
export const MORE: Size = { width: PACKAGE, height: PACKAGE };
/** How far a pet overlaps the object it stands by, so the two read as together; a playing pair, closer still. */
const TUCK = 8;
const PAIR_TUCK = 14;
/** How far behind the one before it each pet of a carrying crew stands, at each end of their trips. */
const CREW_SPREAD = 10;

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(value, high));

/** Where an area's centre is on a floor of `size`: at its fractions, but far enough in that its circle and name fit. */
export function centreOf(point: FactoryPoint, size: Size, radius = RADIUS): Spot {
  return {
    x: clamp(point.x * size.width, radius, size.width - radius),
    y: clamp(point.y * size.height, radius, size.height - radius - LABEL.gap - LABEL.height),
  };
}

/** The point an area dragged to centre on `spot` drops at: kept on the floor, as fractions of it. */
export function pointAt(spot: Spot, size: Size, radius = RADIUS): FactoryPoint {
  const centre = centreOf({ x: spot.x / size.width, y: spot.y / size.height }, size, radius);
  return { x: clamp(centre.x / size.width, 0, 1), y: clamp(centre.y / size.height, 0, 1) };
}

/**
 * The largest an area's circle grows on a floor of `size`: up to MAX_RADIUS, while the default layout's areas, each
 * with its name under it, stay a name's gap apart. Never less than RADIUS.
 */
export function largestOn(size: Size): number {
  const apart = (radius: number): boolean => {
    const centres = FACTORY_STEPS.map((step) => centreOf(DEFAULT_FACTORY_LAYOUT[step], size, radius));
    return centres.every((one, index) =>
      centres
        .slice(index + 1)
        .every((other) => Math.hypot(one.x - other.x, one.y - other.y) >= 2 * radius + 2 * LABEL.gap + LABEL.height),
    );
  };
  let radius = MAX_RADIUS;
  while (radius > RADIUS && !apart(radius)) radius -= 1;
  return radius;
}

export type Facing = 'left' | 'right';

/** A pet's top-left and the way it looks. */
export interface Placed {
  at: Spot;
  facing: Facing;
}

/**
 * What a task shows at rest, by the room it takes: its object alone (a package); a playing pair, a pet either side of
 * its object; or a crew, its pets in a row by its object, the first next to it and the rest behind. One pet idling or
 * waiting is a crew of one; a carrying crew stands so at both ends of its trips, by its object and by its pile.
 */
export type Rest = { kind: 'package' } | { kind: 'pair' } | { kind: 'crew'; crew: number };

export const restOf = (task: FactoryTask): Rest =>
  task.worker === null
    ? { kind: 'package' }
    : task.worker === 'playing'
      ? { kind: 'pair' }
      : { kind: 'crew', crew: task.crew };

/** The room a task takes at rest, at full size: the box round its object and its pets. */
export function sizeOf(rest: Rest): Size {
  switch (rest.kind) {
    case 'package':
      return { width: PACKAGE, height: PACKAGE };
    case 'pair':
      return { width: 2 * PET + BOX - 2 * PAIR_TUCK, height: PET };
    case 'crew':
      return { width: (rest.crew - 1) * CREW_SPREAD + PET + BOX - TUCK, height: PET };
  }
}

/** A task's things at rest: its object's top-left and size, and each pet's top-left and the way it looks. */
export interface Parts {
  object: { at: Spot; size: number };
  pets: Placed[];
}

/**
 * Where a task's things stand in the room it takes, whose top-left is `at`, drawn at `scale`: all on the room's floor,
 * each pet facing its object. A crew's object is on its `side` of the crew.
 */
export function partsOf(rest: Rest, at: Spot, scale: number, side: Facing = 'right'): Parts {
  const by = (x: number, y = 0): Spot => ({ x: at.x + x * scale, y: at.y + y * scale });
  const box = (x: number) => ({ at: by(x, PET - BOX), size: BOX * scale });
  switch (rest.kind) {
    case 'package':
      return { object: { at, size: PACKAGE * scale }, pets: [] };
    case 'pair':
      return {
        object: box(PET - PAIR_TUCK),
        pets: [
          { at: by(0), facing: 'right' },
          { at: by(PET + BOX - 2 * PAIR_TUCK), facing: 'left' },
        ],
      };
    case 'crew': {
      const behind = (rest.crew - 1) * CREW_SPREAD;
      const crew = Array.from({ length: rest.crew }, (_, index) => index * CREW_SPREAD);
      return side === 'right'
        ? { object: box(behind + PET - TUCK), pets: crew.map((back) => ({ at: by(behind - back), facing: side })) }
        : { object: box(0), pets: crew.map((back) => ({ at: by(BOX - TUCK + back), facing: side })) };
    }
  }
}

/** Where a carrying crew piles its loads in the next area: the room's top-left on the floor, as drawn there. */
export interface Pile {
  at: Spot;
  scale: number;
  /** Which side of the crew the pile sits: away from the area the crew comes from. */
  side: Facing;
}

/** A carrying crew's trips, on the floor: its pile, and each pet's top-left at each end, drawn `size` as it walks. */
export interface Walk {
  pile: { at: Spot; size: number };
  size: number;
  ends: { from: Spot; to: Spot }[];
}

/**
 * Where a carrying crew whose room at home has its top-left at `home` on the floor, drawn at `scale`, walks to its
 * `pile` and back. It walks drawn at the smaller of the two areas' sizes, and its pile is drawn so too, so the crew and
 * its loads match. At each end each pet stands inside the room drawn for it there, and so does the pile: on the same
 * floor, centred on what is drawn there.
 */
export function walkOf(rest: Rest, home: Spot, scale: number, pile: Pile): Walk {
  const walking = Math.min(scale, pile.scale);
  const there = partsOf(rest, pile.at, pile.scale, pile.side);
  const within = (at: Spot, drawn: number, size: number): Spot => ({
    x: at.x + (drawn - size) / 2,
    y: at.y + drawn - size,
  });
  return {
    pile: { at: within(there.object.at, there.object.size, BOX * walking), size: BOX * walking },
    size: PET * walking,
    ends: partsOf(rest, home, scale).pets.map((pet, index) => ({
      from: within(pet.at, PET * scale, PET * walking),
      to: within(there.pets[index]!.at, PET * pile.scale, PET * walking),
    })),
  };
}

/** A task's place in its area: its room's top-left, from the circle's top-left, and its crew's pile, if it has one. */
export interface Slot {
  at: Spot;
  pile: Pile | null;
}

/** An area on the floor: its circle, how big its things are drawn in it, and where each sits. */
export interface AreaPlan {
  centre: Spot;
  radius: number;
  /** How big its things are drawn, as a share of their full size. */
  scale: number;
  /** Its first tasks' places, in order; the rest wait behind `more`. */
  slots: readonly Slot[];
  /** The top-left of the chip counting its tasks with no room, from the circle's top-left; null when all have room. */
  more: Spot | null;
}

/**
 * Every area's circle, grown no larger than the floor leaves room for, and where each of its things sits, all inside
 * it: its tasks in order, then a chip counting any with no room, then a pile for each crew carrying work in from the
 * area before. Piles take room first, so every crew has somewhere to put its loads down, and the circle turns over to
 * put them nearest where their crews come from.
 */
export function planFloor(scene: FactoryScene, layout: FactoryLayout, size: Size): Record<FactoryStep, AreaPlan> {
  const plans = {} as Record<FactoryStep, AreaPlan>;
  const largest = largestOn(size);
  // The area before: its centre, and its carrying tasks that have room, with their slots.
  let before: { centre: Spot; crews: { task: FactoryTask; slot: Slot }[] } | null = null;
  for (const step of FACTORY_STEPS) {
    const tasks = scene[step];
    const crews = before?.crews ?? [];
    const { fitted, sizes, shown, piled } = roomIn(
      tasks.map((task) => sizeOf(restOf(task))),
      crews.map(({ task }) => sizeOf(restOf(task))),
      largest,
    );
    const chip = shown < tasks.length ? 1 : 0;
    const centre = centreOf(layout[step], size, fitted.radius);
    const source: Spot = before?.centre ?? centre;
    const origin = { x: centre.x - fitted.radius, y: centre.y - fitted.radius };
    const slots =
      piled > 0 ? towards(fitted, sizes, piled, { x: source.x - origin.x, y: source.y - origin.y }) : fitted.slots;
    const side: Facing = source.x < centre.x ? 'right' : 'left';
    crews.slice(0, piled).forEach(({ slot }, index) => {
      const at = slots[shown + chip + index]!;
      slot.pile = { at: { x: origin.x + at.x, y: origin.y + at.y }, scale: fitted.scale, side };
    });
    const own: Slot[] = slots.slice(0, shown).map((at) => ({ at, pile: null }));
    plans[step] = { centre, radius: fitted.radius, scale: fitted.scale, slots: own, more: chip ? slots[shown]! : null };
    before = {
      centre,
      crews: own.flatMap((slot, index) => (tasks[index]!.worker === 'carrying' ? [{ task: tasks[index]!, slot }] : [])),
    };
  }
  return plans;
}

/**
 * As many of an area's tasks, and of the piles carried in, as fit in its circle: every pile before any task, then its
 * tasks in order, with a chip for the rest. Nothing at all always fits.
 */
function roomIn(tasks: readonly Size[], piles: readonly Size[], largest: number) {
  const attempt = (count: number) => {
    const piled = Math.min(count, piles.length);
    const shown = count - piled;
    const sizes = [...tasks.slice(0, shown), ...(shown < tasks.length ? [MORE] : []), ...piles.slice(0, piled)];
    const fitted = fit(sizes, largest);
    return fitted && { fitted, shown, piled, sizes };
  };
  const all = attempt(tasks.length + piles.length);
  if (all) return all;
  let [low, high] = [0, tasks.length + piles.length - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (attempt(middle)) low = middle;
    else high = middle - 1;
  }
  return attempt(low)!;
}

/**
 * The slots as they are, or turned over left to right, top to bottom, or both, each box still on its row's floor:
 * whichever puts the last `piled`, the piles, nearest `source`, from the circle's top-left.
 */
function towards({ radius, scale, row, slots }: Fit, sizes: readonly Size[], piled: number, source: Spot): Spot[] {
  const turned = (across: boolean, down: boolean): Spot[] =>
    slots.map(({ x, y }, index) => {
      const { width, height } = sizes[index]!;
      return {
        x: across ? 2 * radius - x - width * scale : x,
        y: down ? 2 * radius + row - y - 2 * height * scale : y,
      };
    });
  const away = (turn: Spot[]): number =>
    turn.slice(-piled).reduce((sum, { x, y }, index) => {
      const { width, height } = sizes[sizes.length - piled + index]!;
      return sum + Math.hypot(x + (width * scale) / 2 - source.x, y + (height * scale) / 2 - source.y);
    }, 0);
  const turns = [turned(false, false), turned(true, false), turned(false, true), turned(true, true)];
  return turns.reduce((best, turn) => (away(turn) < away(best) ? turn : best));
}
