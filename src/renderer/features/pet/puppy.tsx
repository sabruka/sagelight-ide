// The puppy, side-on and facing right: a big round head with a snout, one floppy ear and a little tail.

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
  idle: [STANDING, { ...STANDING, squash: 0.96, ear: 8, tail: 22 }],
  move: [
    { ...STANDING, lean: -8, legs: { frontNear: -88, frontFar: -76, backNear: 22, backFar: -22 }, tail: 18 },
    { ...STANDING, lift: -2, lean: -8, legs: { frontNear: -82, frontFar: -70, backNear: -22, backFar: 22 }, ear: 10 },
  ],
  play: [
    {
      ...STANDING,
      lift: -8,
      lean: -12,
      legs: { frontNear: -155, frontFar: -60, backNear: 18, backFar: 28 },
      ear: -14,
      tail: 25,
      happy: true,
    },
    { ...STANDING, squash: 0.94, legs: { frontNear: -40, frontFar: -12, backNear: 0, backFar: 0 }, ear: 6 },
  ],
};

const HIPS = { x: 35, y: 82 };
const SHOULDERS = { x: 61, y: 81 };

export function Puppy({ pose, frame, paint }: DrawingProps) {
  const { lift, squash, lean, legs, ear, tail, happy } = STANCES[pose][frame];
  const leg = (x: number, y: number, length: number, angle: number, fill: string) => (
    <Limb x={x} y={y} length={length} width={10} angle={angle} fill={fill} paint={paint} />
  );
  return (
    <g transform={`translate(0 ${lift})`}>
      {leg(HIPS.x - 6, HIPS.y, 14, legs.backFar, paint.shade)}
      {leg(HIPS.x, HIPS.y, 14, legs.backNear, paint.body)}
      <g transform={`rotate(${lean} ${HIPS.x} ${HIPS.y}) ${squashAt(45, squash)}`}>
        <Tube
          d="M 25 70 Q 14 66 13 53"
          width={5.5}
          fill={paint.body}
          paint={paint}
          transform={`rotate(${tail} 25 70)`}
        />
        {leg(SHOULDERS.x - 5, SHOULDERS.y, 15, legs.frontFar, paint.shade)}
        {/* The body, with a shaded belly. */}
        <ellipse cx={45} cy={73} rx={24} ry={15} fill={paint.shade} {...outline(paint)} />
        <ellipse cx={45} cy={71.5} rx={22} ry={11.5} fill={paint.body} />
        <Blob fill={paint.body} paint={paint}>
          <circle cx={63} cy={42} r={23} />
          <ellipse cx={82.5} cy={51} rx={11.5} ry={9} />
        </Blob>
        <ellipse cx={75.5} cy={52} rx={4.2} ry={2.5} fill={paint.shade} />
        <Eye x={74} y={41.5} r={4.5} paint={paint} happy={happy} />
        <ellipse cx={92.5} cy={47} rx={3.6} ry={3} fill={paint.ink} />
        {happy ? (
          <path d="M 92 52 Q 92 60 85.5 58 Q 85 54 88 52 Z" fill={paint.shade} {...outline(paint)} />
        ) : (
          <path d="M 92 51 Q 91 56 86 55.5" fill="none" {...outline(paint)} />
        )}
        {/* The floppy ear, hanging from the top of the head. */}
        <path
          d="M 57 21 C 46 17 37 30 40 46 C 41.5 54 50 55 52 47 C 54 38 60 30 57 21 Z"
          fill={paint.shade}
          transform={`rotate(${ear} 55 23)`}
          {...outline(paint)}
        />
        {leg(SHOULDERS.x, SHOULDERS.y, 15, legs.frontNear, paint.body)}
      </g>
    </g>
  );
}
