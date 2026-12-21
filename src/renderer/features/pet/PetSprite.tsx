import { useEffect, useState } from 'react';
import type { Sprite } from './sprites';

/** What a sprite's white and grey are painted in; its black stays black. */
export interface PetPalette {
  body: string;
  shade: string;
}

/** Black and white with grey shading: how the pets look outside the Factory. */
export const BLACK_AND_WHITE: PetPalette = { body: '#ffffff', shade: '#9ca3af' };
const INK = '#111111';

/** How long each of an animation's two frames shows. */
export const FRAME_MS = 400;

/** Which of an animation's two frames shows now, flipping every FRAME_MS. */
export function useFrame(): 0 | 1 {
  const [frame, setFrame] = useState<0 | 1>(0);
  useEffect(() => {
    const timer = window.setInterval(() => setFrame((shown) => (shown === 0 ? 1 : 0)), FRAME_MS);
    return () => window.clearInterval(timer);
  }, []);
  return frame;
}

interface Run {
  x: number;
  y: number;
  width: number;
  colour: 'k' | 'w' | 'g';
}

const drawn = new WeakMap<Sprite, Run[]>();

/** Each row's stretches of one colour, so a sprite draws as a few dozen rects instead of hundreds. */
function runsOf(sprite: Sprite): Run[] {
  const known = drawn.get(sprite);
  if (known) return known;
  const runs: Run[] = [];
  sprite.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const colour = row[x]!;
      let end = x + 1;
      while (row[end] === colour) end += 1;
      if (colour === 'k' || colour === 'w' || colour === 'g') runs.push({ x, y, width: end - x, colour });
      x = end;
    }
  });
  drawn.set(sprite, runs);
  return runs;
}

interface PetSpriteProps {
  sprite: Sprite;
  /** Width and height, in CSS pixels or, inside another SVG, in its units. */
  size: number;
  palette?: PetPalette;
  /** Faces left: sprites are drawn facing right. */
  flipped?: boolean;
  /** Where it sits inside another SVG. */
  x?: number;
  y?: number;
}

/** A pixel-art sprite, crisp at any size. */
export function PetSprite({ sprite, size, palette = BLACK_AND_WHITE, flipped = false, x, y }: PetSpriteProps) {
  const fill = { k: INK, w: palette.body, g: palette.shade };
  const rows = sprite.length;
  return (
    <svg
      aria-hidden="true"
      x={x}
      y={y}
      width={size}
      height={size}
      viewBox={`0 0 ${rows} ${rows}`}
      shapeRendering="crispEdges"
    >
      <g transform={flipped ? `matrix(-1 0 0 1 ${rows} 0)` : undefined}>
        {runsOf(sprite).map((run) => (
          <rect key={`${run.y}:${run.x}`} x={run.x} y={run.y} width={run.width} height={1} fill={fill[run.colour]} />
        ))}
      </g>
    </svg>
  );
}
