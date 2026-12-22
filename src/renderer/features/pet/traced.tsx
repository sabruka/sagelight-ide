// What a pet traced from a VPet's pixel frames is drawn from. scripts/trace-vpet/trace.mjs writes each such pet's file
// as its frames handed to `tracedPet`.

import type { ComponentType } from 'react';
import type { DrawingProps, Palette, PetPose } from './parts';

/** One frame as one filled path per paint. Each covers its own paint and every paint stacked above it. */
export type TracedFrame = Readonly<Record<keyof Palette, string>>;

/** Bottom first: ink is the whole silhouette, and each paint above it covers only what is that paint or higher. */
const STACK: readonly (keyof Palette)[] = ['ink', 'main', 'light', 'shade', 'shine'];

/** A drawing of a traced pet's two frames of each pose. */
export function tracedPet(frames: Readonly<Record<PetPose, readonly [TracedFrame, TracedFrame]>>) {
  const Drawing: ComponentType<DrawingProps> = ({ pose, frame, paint }) => {
    const traced = frames[pose][frame];
    return <g>{STACK.map((slot) => traced[slot] && <path key={slot} d={traced[slot]} fill={paint[slot]} />)}</g>;
  };
  return Drawing;
}
