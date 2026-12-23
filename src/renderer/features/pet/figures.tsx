// The pets and the things the Factory's pets work on as drawn things. Everything outside src/renderer/features/pet draws
// them through these two components only, so how they are drawn can change without touching their callers.

import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import type { PetId } from '@shared/pets';
import { HappyFace, RestingFace, SickFace } from './bug-face';
import { Kitten } from './kitten';
import { Materials } from './materials';
import { Package } from './package';
import type { DrawingProps, ObjectDrawingProps, ObjectLook, Palette, PetPose } from './parts';
import { Puppy } from './puppy';
import { ShinyBox } from './shiny-box';
import { Slime } from './slime';
import { Slirdy } from './slirdy';
import { Slosslady } from './slosslady';

export { OBJECT_LOOKS, PET_POSES, type ObjectLook, type Palette, type PetPose } from './parts';

const INK = '#111111';

/** Four greys and black: how the pets look outside the Factory. */
export const GREYSCALE: Palette = {
  main: '#b4b9c1',
  light: '#f3f4f6',
  ink: INK,
  shade: '#737a85',
  shine: '#ffffff',
};

/** A pet dressed in one hue, as the Factory dresses each task's pet: its body, a tint, a shade and a shine of the hue. */
export function paletteOfHue(hue: number): Palette {
  return {
    main: `hsl(${hue} 70% 62%)`,
    light: `hsl(${hue} 78% 83%)`,
    ink: INK,
    shade: `hsl(${hue} 50% 37%)`,
    shine: `hsl(${hue} 100% 96%)`,
  };
}

/** Cardboard browns: a package keeps them whatever task it holds. */
export const PACKAGE_PALETTE: Palette = {
  main: '#c08a52',
  light: '#dcae78',
  ink: INK,
  shade: '#8a5a2b',
  shine: '#f3dcb8',
};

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
  slosslady: Slosslady,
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
  /** The five paints it is drawn in; GREYSCALE by default. */
  palette?: Palette;
  /** The way it looks. Pets are drawn side-on, facing right unless told otherwise. */
  facing?: 'left' | 'right';
}

/** A pet in one frame of one pose, drawn as its own `<svg>`, so it fits in HTML or inside another SVG. */
export function PetFigure({ pet, pose, frame, palette = GREYSCALE, facing = 'right', ...placed }: PetFigureProps) {
  const Drawing = DRAWINGS[pet];
  return (
    <Figure mirrored={facing === 'left'} {...placed}>
      <Drawing pose={pose} frame={frame} paint={palette} />
    </Figure>
  );
}

const OBJECTS: Readonly<Record<ObjectLook, ComponentType<ObjectDrawingProps>>> = {
  package: Package,
  materials: Materials,
  box: Package,
  'shiny-box': ShinyBox,
  sick: SickFace,
  resting: RestingFace,
  happy: HappyFace,
};

interface ObjectFigureProps extends PlacedProps {
  look: ObjectLook;
  /** Which of its two frames shows (`useFrame`): a shiny box glints and a face moves; the rest stay still. */
  frame: 0 | 1;
  /** Its task's five paints; GREYSCALE by default. A package is cardboard whatever it is given. */
  palette?: Palette;
}

/** Something a pet works on, drawn as its own `<svg>`, standing on the same floor as the pets. */
export function ObjectFigure({ look, frame, palette = GREYSCALE, ...placed }: ObjectFigureProps) {
  const Drawing = OBJECTS[look];
  return (
    <Figure {...placed}>
      <Drawing frame={frame} paint={look === 'package' ? PACKAGE_PALETTE : palette} />
    </Figure>
  );
}
