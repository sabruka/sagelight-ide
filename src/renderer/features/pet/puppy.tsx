// The puppy, side-on and facing right: a big round head with a pale muzzle and a patch over its eye, one floppy ear,
// a spot on its back and a little tail.

import {
  Blob,
  Eye,
  Limb,
  outline,
  Snore,
  squashAt,
  STANDING,
  Tube,
  type DrawingProps,
  type FourLegStance,
  type PetPose,
} from './parts';

/** Lying on the floor, its chin on its front paws and its tail drooping to the floor behind it. */
const ASLEEP: FourLegStance = {
  ...STANDING,
  lift: 8,
  nod: 18,
  legs: { frontNear: -90, frontFar: -84, backNear: -90, backFar: -90 },
  ear: 6,
  tail: -96,
  mood: 'asleep',
};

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
      mood: 'happy',
    },
    { ...STANDING, squash: 0.94, legs: { frontNear: -40, frontFar: -12, backNear: 0, backFar: 0 }, ear: 6 },
  ],
  sleep: [ASLEEP, { ...ASLEEP, squash: 1.03 }],
};

const HIPS = { x: 35, y: 82 };
const SHOULDERS = { x: 61, y: 81 };
const NECK = { x: 54, y: 64 };

export function Puppy({ pose, frame, paint }: DrawingProps) {
  const { lift, squash, lean, nod, legs, ear, tail, mood } = STANCES[pose][frame];
  const leg = (x: number, y: number, length: number, angle: number, fill: string, paw?: string) => (
    <Limb x={x} y={y} length={length} width={10} angle={angle} fill={fill} paint={paint} tip={paw} />
  );
  return (
    <g>
      <g transform={`translate(0 ${lift})`}>
        {leg(HIPS.x - 6, HIPS.y, 14, legs.backFar, paint.shade)}
        {leg(HIPS.x, HIPS.y, 14, legs.backNear, paint.main, paint.light)}
        <g transform={`rotate(${lean} ${HIPS.x} ${HIPS.y}) ${squashAt(45, squash)}`}>
          <Tube
            d="M 25 70 Q 14 66 13 53"
            width={5.5}
            fill={paint.main}
            paint={paint}
            transform={`rotate(${tail} 25 70)`}
            tip={[paint.light, 'M 13.6 58 Q 13.2 55.5 13 53']}
          />
          {leg(SHOULDERS.x - 5, SHOULDERS.y, 15, legs.frontFar, paint.shade)}
          {/* The body: shaded underneath, a pale chest under the chin, a spot on the back. */}
          <ellipse cx={45} cy={73} rx={24} ry={15} fill={paint.shade} {...outline(paint)} />
          <ellipse cx={45} cy={71.5} rx={22} ry={11.5} fill={paint.main} />
          <ellipse cx={62} cy={78} rx={6.5} ry={6.5} fill={paint.light} />
          <ellipse cx={34} cy={66.5} rx={7} ry={4.2} fill={paint.shade} transform="rotate(-12 34 66.5)" />
          <g transform={`rotate(${nod} ${NECK.x} ${NECK.y})`}>
            <Blob fill={paint.main} paint={paint}>
              <circle cx={63} cy={42} r={23} />
              <ellipse cx={82.5} cy={51} rx={11.5} ry={9} />
            </Blob>
            {/* The pale muzzle, and a patch over the eye. */}
            <path
              d="M 72 52.5 C 74 46 84 44.5 91 46 C 95 49 94.5 57.5 88 59.3 C 81 60.5 72.5 59 72 52.5 Z"
              fill={paint.light}
            />
            <ellipse cx={73} cy={39.5} rx={8.2} ry={7.6} fill={paint.shade} />
            <path
              d="M 51 25.5 Q 60 20.5 70 22.5"
              fill="none"
              stroke={paint.light}
              strokeWidth={2.6}
              strokeLinecap="round"
            />
            <ellipse cx={75.5} cy={53} rx={3.6} ry={2.2} fill={paint.shade} />
            <Eye x={74} y={41.5} r={4.5} paint={paint} mood={mood} />
            <ellipse cx={92.5} cy={47} rx={3.6} ry={3} fill={paint.ink} />
            <ellipse cx={93.4} cy={45.9} rx={1.2} ry={0.8} fill={paint.shine} />
            {mood === 'happy' ? (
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
          </g>
          {leg(SHOULDERS.x, SHOULDERS.y, 15, legs.frontNear, paint.main, paint.light)}
        </g>
      </g>
      {pose === 'sleep' && (
        <Snore x={frame === 0 ? 80 : 83} y={frame === 0 ? 34 : 28} size={frame === 0 ? 6 : 7.5} paint={paint} />
      )}
    </g>
  );
}
