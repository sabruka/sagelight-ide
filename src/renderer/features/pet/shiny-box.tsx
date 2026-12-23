// A task's box once it is done: the box in the task's colours, a glint sweeping across its front and sparkles round it.

import { Package } from './package';
import { Sparkle, type ObjectDrawingProps } from './parts';

/** Where the glint crosses the box's front, and where the sparkles twinkle, in each of the two frames. */
const FRAMES = [
  {
    glint: 30,
    sparkles: [
      { x: 86, y: 18, size: 12 },
      { x: 9, y: 62, size: 7 },
    ],
  },
  {
    glint: 64,
    sparkles: [
      { x: 14, y: 16, size: 11 },
      { x: 91, y: 70, size: 7 },
    ],
  },
] as const;

export function ShinyBox({ paint, frame }: ObjectDrawingProps) {
  const { glint, sparkles } = FRAMES[frame];
  return (
    <g>
      <Package paint={paint} />
      {/* A slanted streak of light, wide then thin, kept within the box's front, and its glance off the lid. */}
      <path d={`M ${glint} 45 h 9 l -8 42 h -9 Z`} fill={paint.shine} />
      <path d={`M ${glint + 13} 45 h 3 l -8 42 h -3 Z`} fill={paint.shine} />
      <path d={`M ${glint + 4} 33 h 7 l -2 9 h -7 Z`} fill={paint.shine} />
      {sparkles.map((sparkle) => (
        <Sparkle key={sparkle.x} {...sparkle} paint={paint} />
      ))}
    </g>
  );
}
