// A task's raw materials, before anyone builds it: two planks, a block and a nut in a pile, sitting on GROUND.

import { outline, type ObjectDrawingProps } from './parts';

export function Materials({ paint }: ObjectDrawingProps) {
  return (
    <g>
      {/* The plank underneath, lit along its top, with a knot. */}
      <g transform="rotate(-4 40 88)">
        <rect x={6} y={81} width={68} height={13} rx={4} fill={paint.main} {...outline(paint)} />
        <rect x={9} y={83} width={62} height={3} rx={1.5} fill={paint.light} />
        <ellipse cx={20} cy={89} rx={3.5} ry={2} fill={paint.shade} />
      </g>
      {/* A second plank laid across it, leaning up to the right. */}
      <g transform="rotate(-12 64 76)">
        <rect x={34} y={70} width={60} height={13} rx={4} fill={paint.main} {...outline(paint)} />
        <rect x={37} y={72} width={54} height={3} rx={1.5} fill={paint.light} />
        <ellipse cx={80} cy={78} rx={3.5} ry={2} fill={paint.shade} />
      </g>
      {/* A block on the left: its front, its lit top and its shaded side. */}
      <path d="M 12 54 L 22 45 L 50 45 L 50 72 L 40 81 L 12 81 Z" fill={paint.main} {...outline(paint)} />
      <path d="M 12 54 L 22 45 L 50 45 L 40 54 Z" fill={paint.light} />
      <path d="M 40 54 L 50 45 L 50 72 L 40 81 Z" fill={paint.shade} />
      <path d="M 12 54 L 40 54 L 40 81 M 40 54 L 50 45" fill="none" {...outline(paint, 1.8)} />
      <rect x={15} y={58} width={3} height={12} rx={1.5} fill={paint.shine} />
      {/* A nut resting on the planks, its hole dark. */}
      <g transform="rotate(-12 72 55)">
        <path d="M 66 44 L 79 44 L 86 55 L 79 66 L 66 66 L 59 55 Z" fill={paint.light} {...outline(paint)} />
        <circle cx={72.5} cy={55} r={5} fill={paint.shade} {...outline(paint, 1.8)} />
        <rect x={64} y={47.5} width={6} height={2.4} rx={1.2} fill={paint.shine} />
      </g>
    </g>
  );
}
