// The kitten, side-on and facing right: a big round head with pointed ears and whiskers, and a curled tail.

import {
  Blob,
  Eye,
  Limb,
  outline,
  squashAt,
  STANDING,
  Tube,
  type DrawingProps,
  type FourLegStance,
  type PetPose,
} from './parts';

const STANCES: Readonly<Record<PetPose, readonly [FourLegStance, FourLegStance]>> = {
  idle: [STANDING, { ...STANDING, squash: 0.96, ear: -10, tail: 14 }],
  move: [
    { ...STANDING, lean: -8, legs: { frontNear: -88, frontFar: -76, backNear: 22, backFar: -22 }, tail: -8 },
    { ...STANDING, lift: -2, lean: -8, legs: { frontNear: -82, frontFar: -70, backNear: -22, backFar: 22 }, tail: 8 },
  ],
  play: [
    {
      ...STANDING,
      lift: -5,
      lean: -6,
      legs: { frontNear: -160, frontFar: -60, backNear: 18, backFar: 28 },
      ear: -8,
      tail: 18,
      happy: true,
    },
    { ...STANDING, squash: 0.94, legs: { frontNear: -45, frontFar: -12, backNear: 0, backFar: 0 }, tail: -10 },
  ],
};

const HIPS = { x: 34, y: 83 };
const SHOULDERS = { x: 60, y: 80 };

export function Kitten({ pose, frame, paint }: DrawingProps) {
  const { lift, squash, lean, legs, ear, tail, happy } = STANCES[pose][frame];
  const leg = (x: number, y: number, length: number, angle: number, fill: string) => (
    <Limb x={x} y={y} length={length} width={9} angle={angle} fill={fill} paint={paint} />
  );
  return (
    <g transform={`translate(0 ${lift})`}>
      {leg(HIPS.x - 6, HIPS.y, 13, legs.backFar, paint.shade)}
      {leg(HIPS.x, HIPS.y, 13, legs.backNear, paint.body)}
      <g transform={`rotate(${lean} ${HIPS.x} ${HIPS.y}) ${squashAt(44, squash)}`}>
        {/* The tail, curling up at its tip. */}
        <Tube
          d="M 23 76 C 12 74 9 62 14 53 C 18 47 24 49 23 54"
          width={5}
          fill={paint.body}
          paint={paint}
          transform={`rotate(${tail} 23 76)`}
        />
        {leg(SHOULDERS.x - 5, SHOULDERS.y, 16, legs.frontFar, paint.shade)}
        {/* The body, with a shaded belly. */}
        <ellipse cx={44} cy={75} rx={23} ry={13} fill={paint.shade} {...outline(paint)} />
        <ellipse cx={44} cy={73.5} rx={21} ry={10} fill={paint.body} />
        {/* The ears, behind the head: the far one in shade, the near one with a shaded inside. */}
        <path d="M 46 33 L 49 13 L 62 26 Z" fill={paint.shade} {...outline(paint)} />
        <g transform={`rotate(${ear} 76 30)`}>
          <path d="M 66 29 L 73 11 L 85 34 Z" fill={paint.body} {...outline(paint)} />
          <path d="M 70 27 L 73.5 17.5 L 80 30 Z" fill={paint.shade} />
        </g>
        <Blob fill={paint.body} paint={paint}>
          <circle cx={63} cy={45} r={22} />
          <ellipse cx={81} cy={55} rx={8} ry={7} />
        </Blob>
        <ellipse cx={73.5} cy={55.5} rx={3.8} ry={2.3} fill={paint.shade} />
        <Eye x={74} y={45.5} r={4.5} paint={paint} happy={happy} />
        <ellipse cx={88.5} cy={52} rx={2} ry={1.6} fill={paint.ink} />
        {happy ? (
          <path d="M 88 55 Q 88 61 83.5 59.5 Q 83.5 56.5 85.5 55 Z" fill={paint.shade} {...outline(paint)} />
        ) : (
          <path d="M 88 55 Q 87.5 58.5 84.5 58" fill="none" {...outline(paint)} />
        )}
        <path d="M 77 56 L 95 52.5 M 77 58.5 L 95 60.5" fill="none" {...outline(paint, 1.4)} />
        {leg(SHOULDERS.x, SHOULDERS.y, 16, legs.frontNear, paint.body)}
      </g>
    </g>
  );
}
