// A bug as a round face in the bug's colours, on GROUND, getting better as it moves through the flow: sick with a
// thermometer, then resting with its eyes shut under an ice pack, then happy. The three share one head, so they live
// in one file.

import type { ReactNode } from 'react';
import { Eye, outline, Sparkle, type ObjectDrawingProps, type Palette } from './parts';

/** The head: shaded round its lower rim, lit at the top left, blushing at the cheeks; lifted by `lift`. */
function Head({ paint, lift = 0, children }: { paint: Palette; lift?: number; children: ReactNode }) {
  return (
    <g transform={`translate(0 ${lift})`}>
      <circle cx={50} cy={63} r={32} fill={paint.shade} {...outline(paint)} />
      <circle cx={50} cy={60} r={29} fill={paint.main} />
      <ellipse cx={37} cy={42} rx={7} ry={3.6} fill={paint.shine} transform="rotate(-30 37 42)" />
      <ellipse cx={30} cy={70} rx={5.5} ry={3.4} fill={paint.light} />
      <ellipse cx={70} cy={70} rx={5.5} ry={3.4} fill={paint.light} />
      {children}
    </g>
  );
}

/** Heavy-lidded and worried, a wobbly mouth round a thermometer, a bead of sweat sliding down. */
export function SickFace({ paint, frame }: ObjectDrawingProps) {
  const sweat = frame === 0 ? 38 : 42;
  return (
    <Head paint={paint}>
      {[38, 62].map((x) => (
        <g key={x}>
          <circle cx={x} cy={61} r={3} fill={paint.ink} />
          <path d={`M ${x - 6} 58.5 h 12`} fill="none" {...outline(paint)} />
          <path d={x < 50 ? `M ${x - 6} 49 l 11 4` : `M ${x + 6} 49 l -11 4`} fill="none" {...outline(paint)} />
        </g>
      ))}
      <path d="M 38 78 q 4 -4 8 0 t 8 0" fill="none" {...outline(paint)} />
      {/* The thermometer, its bulb in the mouth, its column of shade running up the tube. */}
      <g transform="rotate(-28 54 78)">
        <rect x={54} y={74.5} width={38} height={7} rx={3.5} fill={paint.shine} {...outline(paint)} />
        <rect x={56} y={76.8} width={20} height={2.4} rx={1.2} fill={paint.shade} />
        <circle cx={55} cy={78} r={4.6} fill={paint.shade} {...outline(paint)} />
      </g>
      <path
        d={`M 80 ${sweat} q -4 6 0 8 q 4 -2 0 -8 Z`}
        fill={paint.light}
        {...outline(paint, 1.8)}
        strokeLinejoin="round"
      />
    </Head>
  );
}

/** Getting better: eyes shut, a calm little smile, an ice pack on its head and a plaster on its cheek. */
export function RestingFace({ paint, frame }: ObjectDrawingProps) {
  return (
    <Head paint={paint} lift={frame === 0 ? 0 : 0.8}>
      <Eye x={38} y={60} r={5.5} paint={paint} mood="asleep" />
      <Eye x={62} y={60} r={5.5} paint={paint} mood="asleep" />
      <path d="M 44 76 q 6 4 12 0" fill="none" {...outline(paint)} />
      {/* The plaster: a rounded strip with a pad in its middle. */}
      <g transform="rotate(-35 72 79)">
        <rect x={63} y={75.5} width={18} height={7} rx={3.5} fill={paint.light} {...outline(paint, 1.8)} />
        <rect x={69} y={76.8} width={6} height={4.4} rx={1} fill={paint.shade} />
      </g>
      {/* The ice pack, tied off at one end, lying a little askew on top. */}
      <g transform={`rotate(${frame === 0 ? -10 : -7} 50 30)`}>
        <rect x={28} y={22} width={44} height={16} rx={8} fill={paint.light} {...outline(paint)} />
        <path d="M 72 26 l 8 -3 v 14 l -8 -3 Z" fill={paint.shade} {...outline(paint, 1.8)} />
        <rect x={34} y={25} width={14} height={3} rx={1.5} fill={paint.shine} />
      </g>
    </Head>
  );
}

/** All better: eyes squeezed shut in a grin, its mouth wide open, a twinkle beside it; it hops on the second frame. */
export function HappyFace({ paint, frame }: ObjectDrawingProps) {
  return (
    <g>
      <Head paint={paint} lift={frame === 0 ? 0 : -3}>
        <Eye x={38} y={58} r={6} paint={paint} mood="happy" />
        <Eye x={62} y={58} r={6} paint={paint} mood="happy" />
        <path d="M 37 69 Q 50 90 63 69 Z" fill={paint.ink} {...outline(paint)} />
        <path d="M 43 78 Q 50 74 57 78 Q 50 84 43 78 Z" fill={paint.light} />
      </Head>
      <Sparkle x={frame === 0 ? 86 : 14} y={frame === 0 ? 26 : 30} size={8} paint={paint} />
    </g>
  );
}
