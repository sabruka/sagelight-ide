// The pieces every pet is drawn from. Each pet faces right in a 100 by 100 box with its feet on GROUND, painted in three
// paints only, so the Factory can dress it in a task's colours.

import type { ReactNode } from 'react';

/** IDLE waits; MOVE walks to the right holding something out in front; PLAY bats at something. Neither thing is drawn. */
export type PetPose = 'idle' | 'move' | 'play';

/** The three paints. Body fills, shade shades, ink draws outlines and faces and never changes. */
export interface Paint {
  body: string;
  shade: string;
  ink: string;
}

export interface DrawingProps {
  pose: PetPose;
  frame: 0 | 1;
  paint: Paint;
}

/** How a four-legged pet holds itself in one frame. Angles are degrees; negative swings forward or tips back. */
export interface FourLegStance {
  /** Lifts the whole pet off the floor: negative is up. */
  lift: number;
  /** Breath: below 1 squats, above 1 stretches. */
  squash: number;
  /** Tips the head and body back about the hips. */
  lean: number;
  /** Each leg's swing, as a Limb angle. */
  legs: { frontNear: number; frontFar: number; backNear: number; backFar: number };
  ear: number;
  tail: number;
  /** Eyes shut in a smile, mouth open. */
  happy: boolean;
}

/** Standing still on all four legs, eyes open. */
export const STANDING: FourLegStance = {
  lift: 0,
  squash: 1,
  lean: 0,
  legs: { frontNear: 0, frontFar: 0, backNear: 0, backFar: 0 },
  ear: 0,
  tail: 0,
  happy: false,
};

/** Where feet and the bottom of a package rest, so figures placed side by side stand on one floor. */
export const GROUND = 96;
const LINE = 2.6;

/** A soft, round ink outline. */
export const outline = (paint: Paint, width = LINE) =>
  ({ stroke: paint.ink, strokeWidth: width, strokeLinejoin: 'round', strokeLinecap: 'round' }) as const;

/** Scales about a point instead of the box's corner. */
export const scaleAbout = (x: number, y: number, sx: number, sy: number): string =>
  `translate(${x} ${y}) scale(${sx} ${sy}) translate(${-x} ${-y})`;

/** Squashes (below 1) or stretches (above 1) onto the floor below x, bulging half as much as it shortens. */
export const squashAt = (x: number, squash: number): string => scaleAbout(x, GROUND, 1 + (1 - squash) / 2, squash);

interface BlobProps {
  fill: string;
  paint: Paint;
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
  paint: Paint;
}

/** A stubby, rounded leg or arm. */
export function Limb({ x, y, length, width, angle, fill, paint }: LimbProps) {
  const r = width / 2;
  return (
    <rect
      x={x - r}
      y={y - r}
      width={width}
      height={length + r}
      rx={r}
      fill={fill}
      transform={`rotate(${angle} ${x} ${y})`}
      {...outline(paint)}
    />
  );
}

interface TubeProps {
  d: string;
  width: number;
  fill: string;
  paint: Paint;
  transform?: string;
}

/** A soft, outlined tube along a path: a tail. */
export function Tube({ d, width, fill, paint, transform }: TubeProps) {
  return (
    <g transform={transform} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} stroke={paint.ink} strokeWidth={width + LINE * 2} />
      <path d={d} stroke={fill} strokeWidth={width} />
    </g>
  );
}

interface EyeProps {
  x: number;
  y: number;
  r: number;
  paint: Paint;
  /** Shut in a happy curve instead of open. */
  happy?: boolean;
}

/** A dot eye with a shine, or a happy curve. */
export function Eye({ x, y, r, paint, happy = false }: EyeProps) {
  if (happy) {
    return <path d={`M ${x - r} ${y + 1} Q ${x} ${y - r * 1.6} ${x + r} ${y + 1}`} fill="none" {...outline(paint)} />;
  }
  return (
    <g>
      <circle cx={x} cy={y} r={r} fill={paint.ink} />
      <circle cx={x + r * 0.3} cy={y - r * 0.38} r={r * 0.38} fill={paint.body} />
    </g>
  );
}
