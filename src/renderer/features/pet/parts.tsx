// The pieces every pet is drawn from. Each pet faces right in a 100 by 100 box with its feet on GROUND, painted in the
// five paints of a Palette only, so the Factory can dress it in a task's colours.

import type { ReactNode } from 'react';

/** IDLE waits; MOVE walks to the right holding something out in front; PLAY bats at something; SLEEP dozes curled up. */
export const PET_POSES = ['idle', 'move', 'play', 'sleep'] as const;
export type PetPose = (typeof PET_POSES)[number];

/**
 * The five paints a pet is drawn in, one for each of rpi_vpet's five bitmap layers. Every fill and outline is one of
 * them, so a palette recolours the whole pet.
 */
export interface Palette {
  /** rpi_vpet's primary: most of the pet, its body or its clothes. */
  main: string;
  /** Secondary: lighter than the body, for a face, a belly, a muzzle, feet. */
  light: string;
  /** Tertiary: outlines, eyes and every line. Near-black in every palette. */
  ink: string;
  /** Quaternary: darker than the body, for shadows, the far side, markings and hair. */
  shade: string;
  /** Quinary: the highlights, such as the shine in an eye. */
  shine: string;
}

export interface DrawingProps {
  pose: PetPose;
  frame: 0 | 1;
  paint: Palette;
}

/**
 * What the Factory's pets work on and carry: a package, for a task of no kind Sagelight can tell; a task's materials,
 * box and shiny box; a bug's sick, resting and happy faces.
 */
export const OBJECT_LOOKS = ['package', 'materials', 'box', 'shiny-box', 'sick', 'resting', 'happy'] as const;
export type ObjectLook = (typeof OBJECT_LOOKS)[number];

export interface ObjectDrawingProps {
  frame: 0 | 1;
  paint: Palette;
}

/** How a face looks: eyes open; shut in a smile with the mouth open; or shut in sleep. */
export type Mood = 'calm' | 'happy' | 'asleep';

/** How a four-legged pet holds itself in one frame. Angles are degrees; negative swings forward or tips back. */
export interface FourLegStance {
  /** Lifts the whole pet off the floor: negative is up. */
  lift: number;
  /** Breath: below 1 squats, above 1 stretches. */
  squash: number;
  /** Tips the head and body back about the hips. */
  lean: number;
  /** Tips the head alone down about the neck: positive lowers it. */
  nod: number;
  /** Each leg's swing, as a Limb angle. */
  legs: { frontNear: number; frontFar: number; backNear: number; backFar: number };
  ear: number;
  tail: number;
  mood: Mood;
}

/** Standing still on all four legs, eyes open. */
export const STANDING: FourLegStance = {
  lift: 0,
  squash: 1,
  lean: 0,
  nod: 0,
  legs: { frontNear: 0, frontFar: 0, backNear: 0, backFar: 0 },
  ear: 0,
  tail: 0,
  mood: 'calm',
};

/** Where feet and the bottom of a package rest, so figures placed side by side stand on one floor. */
export const GROUND = 96;
const LINE = 2.6;

/** A soft, round ink outline. */
export const outline = (paint: Palette, width = LINE) =>
  ({ stroke: paint.ink, strokeWidth: width, strokeLinejoin: 'round', strokeLinecap: 'round' }) as const;

/** Scales about a point instead of the box's corner. */
export const scaleAbout = (x: number, y: number, sx: number, sy: number): string =>
  `translate(${x} ${y}) scale(${sx} ${sy}) translate(${-x} ${-y})`;

/** Squashes (below 1) or stretches (above 1) onto the floor below x, bulging half as much as it shortens. */
export const squashAt = (x: number, squash: number): string => scaleAbout(x, GROUND, 1 + (1 - squash) / 2, squash);

interface BlobProps {
  fill: string;
  paint: Palette;
  /** Unpainted shapes: the blob paints them. */
  children: ReactNode;
}

/** Shapes filled as one, under a single outline round all of them, so a snout grows out of a head without a seam. */
export function Blob({ fill, paint, children }: BlobProps) {
  return (
    <g>
      <g fill={paint.ink} {...outline(paint, LINE * 2)}>
        {children}
      </g>
      <g fill={fill}>{children}</g>
    </g>
  );
}

interface LimbProps {
  /** The joint it swings from. */
  x: number;
  y: number;
  length: number;
  width: number;
  /** Degrees: 0 hangs straight down, -90 points forward, 90 back. */
  angle: number;
  fill: string;
  paint: Palette;
  /** Paints the last stretch of it, a paw or a sock, in another paint. */
  tip?: string;
}

/** A stubby, rounded leg or arm. */
export function Limb({ x, y, length, width, angle, fill, paint, tip }: LimbProps) {
  const r = width / 2;
  // The inside of the rounded end, just within the outline.
  const end = y + length - r;
  const inner = r - LINE / 2;
  return (
    <g transform={`rotate(${angle} ${x} ${y})`}>
      <rect x={x - r} y={y - r} width={width} height={length + r} rx={r} fill={fill} {...outline(paint)} />
      {tip && (
        <path
          d={`M ${x - inner} ${end - r * 0.55} H ${x + inner} V ${end} A ${inner} ${inner} 0 0 1 ${x - inner} ${end} Z`}
          fill={tip}
        />
      )}
    </g>
  );
}

interface TubeProps {
  d: string;
  width: number;
  fill: string;
  paint: Palette;
  transform?: string;
  /** Paints a stretch of the tube's end in another paint: [the paint, the stretch's path]. */
  tip?: readonly [string, string];
}

/** A soft, outlined tube along a path: a tail. */
export function Tube({ d, width, fill, paint, transform, tip }: TubeProps) {
  return (
    <g transform={transform} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} stroke={paint.ink} strokeWidth={width + LINE * 2} />
      <path d={d} stroke={fill} strokeWidth={width} />
      {tip && <path d={tip[1]} stroke={tip[0]} strokeWidth={width} />}
    </g>
  );
}

interface EyeProps {
  x: number;
  y: number;
  r: number;
  paint: Palette;
  mood?: Mood;
}

/** A dot eye with two shines; a happy curve; or, asleep, a curve hanging down with a lash. */
export function Eye({ x, y, r, paint, mood = 'calm' }: EyeProps) {
  if (mood === 'happy') {
    return <path d={`M ${x - r} ${y + 1} Q ${x} ${y - r * 1.6} ${x + r} ${y + 1}`} fill="none" {...outline(paint)} />;
  }
  if (mood === 'asleep') {
    return (
      <path
        d={`M ${x - r} ${y} Q ${x} ${y + r * 1.2} ${x + r} ${y} M ${x - r * 0.75} ${y + r * 0.4} l ${-r * 0.35} ${r * 0.3}`}
        fill="none"
        {...outline(paint)}
      />
    );
  }
  return (
    <g>
      <circle cx={x} cy={y} r={r} fill={paint.ink} />
      <circle cx={x + r * 0.3} cy={y - r * 0.38} r={r * 0.38} fill={paint.shine} />
      <circle cx={x - r * 0.38} cy={y + r * 0.42} r={r * 0.16} fill={paint.shine} />
    </g>
  );
}

/** A four-pointed twinkle in shine, outlined in ink so it shows on any floor. */
export function Sparkle({ x, y, size, paint }: { x: number; y: number; size: number; paint: Palette }) {
  const s = size;
  const d = `M ${x} ${y - s} Q ${x} ${y} ${x + s} ${y} Q ${x} ${y} ${x} ${y + s} Q ${x} ${y} ${x - s} ${y} Q ${x} ${y} ${x} ${y - s} Z`;
  return <path d={d} fill={paint.shine} {...outline(paint, 2)} />;
}

/** A little Z drifting up from a sleeper's head: outlined, so it shows on a light floor and a dark one. */
export function Snore({ x, y, size, paint }: { x: number; y: number; size: number; paint: Palette }) {
  const s = size;
  const d = `M ${x} ${y} h ${s} l ${-s} ${s} h ${s}`;
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} stroke={paint.ink} strokeWidth={s * 0.55} />
      <path d={d} stroke={paint.shine} strokeWidth={s * 0.22} />
    </g>
  );
}
