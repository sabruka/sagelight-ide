// The pets and the Factory's packages as drawn things. Everything outside src/renderer/features/pet draws them through
// these two components only, so how they are drawn can change without touching their callers.

import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import type { PetId } from '@shared/pets';
import { Kitten } from './kitten';
import { Package } from './package';
import type { DrawingProps, Paint, PetPose } from './parts';
import { Puppy } from './puppy';
import { Slime } from './slime';
import { Slirdy } from './slirdy';

export type { PetPose } from './parts';

/** What a pet's white and grey are painted in; its outlines and face stay ink. */
export interface PetPalette {
  body: string;
  shade: string;
}

/** White with grey shading: how the pets look outside the Factory. */
export const BLACK_AND_WHITE: PetPalette = { body: '#ffffff', shade: '#9ca3af' };
const INK = '#111111';
const PACKAGE_PAINT: Paint = { body: '#c08a52', shade: '#8a5a2b', ink: INK };

/** How long each of a pose's two frames shows. */
export const FRAME_MS = 400;

/** Which of a pose's two frames shows now, flipping every FRAME_MS. */
export function useFrame(): 0 | 1 {
  const [frame, setFrame] = useState<0 | 1>(0);
  useEffect(() => {
    const timer = window.setInterval(() => setFrame((shown) => (shown === 0 ? 1 : 0)), FRAME_MS);
    return () => window.clearInterval(timer);
  }, []);
  return frame;
}

const DRAWINGS: Readonly<Record<PetId, ComponentType<DrawingProps>>> = {
  slime: Slime,
  puppy: Puppy,
  kitten: Kitten,
  slirdy: Slirdy,
};

interface PlacedProps {
  /** Width and height, in CSS pixels or, inside another SVG, in its units. */
  size: number;
  /** Where it sits inside another SVG. */
  x?: number;
  y?: number;
}

/** Every figure is drawn in one 100 by 100 box, so pets and packages placed side by side share a floor. */
function Figure({ size, x, y, mirrored = false, children }: PlacedProps & { mirrored?: boolean; children: ReactNode }) {
  return (
    <svg aria-hidden="true" x={x} y={y} width={size} height={size} viewBox="0 0 100 100">
      <g transform={mirrored ? 'matrix(-1 0 0 1 100 0)' : undefined}>{children}</g>
    </svg>
  );
}

interface PetFigureProps extends PlacedProps {
  pet: PetId;
  pose: PetPose;
  /** Which of the pose's two frames shows (`useFrame`). */
  frame: 0 | 1;
  /** What the pet's white and grey are painted in; black and white by default. */
  palette?: PetPalette;
  /** The way it looks. Pets are drawn side-on, facing right unless told otherwise. */
  facing?: 'left' | 'right';
}

/** A pet in one frame of one pose, drawn as its own `<svg>`, so it fits in HTML or inside another SVG. */
export function PetFigure({
  pet,
  pose,
  frame,
  palette = BLACK_AND_WHITE,
  facing = 'right',
  ...placed
}: PetFigureProps) {
  const Drawing = DRAWINGS[pet];
  return (
    <Figure mirrored={facing === 'left'} {...placed}>
      <Drawing pose={pose} frame={frame} paint={{ ...palette, ink: INK }} />
    </Figure>
  );
}

/** A brown cardboard package, drawn as its own `<svg>`. */
export function PackageFigure(placed: PlacedProps) {
  return (
    <Figure {...placed}>
      <Package paint={PACKAGE_PAINT} />
    </Figure>
  );
}
