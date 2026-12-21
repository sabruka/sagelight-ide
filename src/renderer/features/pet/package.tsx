// The Factory's package: a soft, rounded cardboard box with a lid and a strip of tape, sitting on GROUND.

import { outline, type Paint } from './parts';

export function Package({ paint }: { paint: Paint }) {
  return (
    <g>
      {/* The box, darker along its bottom. */}
      <rect x={12} y={40} width={76} height={56} rx={9} fill={paint.shade} {...outline(paint)} />
      <rect x={14} y={41.5} width={72} height={48} rx={7} fill={paint.body} />
      <rect x={44} y={44} width={12} height={17} rx={2} fill={paint.shade} />
      {/* The lid, taped down the middle. */}
      <rect x={8} y={30} width={84} height={16} rx={6} fill={paint.body} {...outline(paint)} />
      <rect x={44} y={31.3} width={12} height={13.4} fill={paint.shade} />
    </g>
  );
}
