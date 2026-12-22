// The Factory's package: a soft, rounded cardboard box with a lid and a strip of shiny tape, sitting on GROUND.

import { outline, type Palette } from './parts';

export function Package({ paint }: { paint: Palette }) {
  return (
    <g>
      {/* The box, darker along its bottom, its tape running down the front. */}
      <rect x={12} y={40} width={76} height={56} rx={9} fill={paint.shade} {...outline(paint)} />
      <rect x={14} y={41.5} width={72} height={48} rx={7} fill={paint.main} />
      <rect x={44} y={44} width={12} height={17} rx={2} fill={paint.light} />
      <rect x={46} y={46} width={2.4} height={11} rx={1.2} fill={paint.shine} />
      {/* The lid, lit along its top edge and taped down the middle. */}
      <rect x={8} y={30} width={84} height={16} rx={6} fill={paint.main} {...outline(paint)} />
      <rect x={11} y={32} width={78} height={3.2} rx={1.6} fill={paint.light} />
      <rect x={44} y={31.3} width={12} height={13.4} fill={paint.light} />
      <rect x={46} y={33} width={2.4} height={8} rx={1.2} fill={paint.shine} />
    </g>
  );
}
