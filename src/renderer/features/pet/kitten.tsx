// The kitten, side-on and facing right: a big round tabby head with pointed ears, a pale muzzle and whiskers, striped
// down its back, and a curled tail.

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

/** Curled on the floor, paws tucked under, head down, its tail wrapped round in front. */
const ASLEEP: FourLegStance = {
  ...STANDING,
  lift: 8,
  nod: 24,
  legs: { frontNear: -90, frontFar: -90, backNear: -90, backFar: -90 },
  ear: -12,
  mood: 'asleep',
};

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
      mood: 'happy',
    },
    { ...STANDING, squash: 0.94, legs: { frontNear: -45, frontFar: -12, backNear: 0, backFar: 0 }, tail: -10 },
  ],
  sleep: [ASLEEP, { ...ASLEEP, squash: 1.03, nod: 26 }],
};

const HIPS = { x: 34, y: 83 };
const SHOULDERS = { x: 60, y: 80 };
const NECK = { x: 54, y: 66 };
/** The tail standing, curling up at its tip; and asleep, along the floor behind the body, its tip curling up in front of the paws. */
const TAIL = 'M 23 76 C 12 74 9 62 14 53 C 18 47 24 49 23 54';
const WRAPPED = 'M 24 78 C 17 80 19 84.5 28 84.5 C 42 84.5 62 85 74 84.5 C 79 84 80 79 76.5 78';

export function Kitten({ pose, frame, paint }: DrawingProps) {
  const { lift, squash, lean, nod, legs, ear, tail, mood } = STANCES[pose][frame];
  const leg = (x: number, y: number, length: number, angle: number, fill: string, paw?: string) => (
    <Limb x={x} y={y} length={length} width={9} angle={angle} fill={fill} paint={paint} tip={paw} />
  );
  const asleep = pose === 'sleep';
  return (
    <g>
      <g transform={`translate(0 ${lift})`}>
        {leg(HIPS.x - 6, HIPS.y, 13, legs.backFar, paint.shade)}
        {leg(HIPS.x, HIPS.y, 13, legs.backNear, paint.main, paint.light)}
        <g transform={`rotate(${lean} ${HIPS.x} ${HIPS.y}) ${squashAt(44, squash)}`}>
          {asleep ? (
            <Tube
              d={WRAPPED}
              width={5}
              fill={paint.main}
              paint={paint}
              tip={[paint.shade, 'M 72 84.6 C 78 84.3 80 79 76.5 78']}
            />
          ) : (
            <Tube
              d={TAIL}
              width={5}
              fill={paint.main}
              paint={paint}
              transform={`rotate(${tail} 23 76)`}
              tip={[paint.shade, 'M 17 49.5 C 20.5 48.5 23.5 50.5 23 54']}
            />
          )}
          {leg(SHOULDERS.x - 5, SHOULDERS.y, 16, legs.frontFar, paint.shade)}
          {/* The body: shaded underneath, with tabby stripes down its back and a pale chest. */}
          <ellipse cx={44} cy={75} rx={23} ry={13} fill={paint.shade} {...outline(paint)} />
          <ellipse cx={44} cy={73.5} rx={21} ry={10} fill={paint.main} />
          <path
            d="M 28 66 Q 30.5 70 30 74 M 36 63.5 Q 38.5 67.5 38 71.5 M 44 63 Q 46.5 67 46 70.5"
            fill="none"
            stroke={paint.shade}
            strokeWidth={2.4}
            strokeLinecap="round"
          />
          <ellipse cx={61} cy={79} rx={6} ry={6} fill={paint.light} />
          <g transform={`rotate(${nod} ${NECK.x} ${NECK.y})`}>
            {/* The ears, behind the head: the far one in shade, the near one pale inside. */}
            <path d="M 46 33 L 49 13 L 62 26 Z" fill={paint.shade} {...outline(paint)} />
            <g transform={`rotate(${ear} 76 30)`}>
              <path d="M 66 29 L 73 11 L 85 34 Z" fill={paint.main} {...outline(paint)} />
              <path d="M 70 27 L 73.5 17.5 L 80 30 Z" fill={paint.light} />
            </g>
            <Blob fill={paint.main} paint={paint}>
              <circle cx={63} cy={45} r={22} />
              <ellipse cx={81} cy={55} rx={8} ry={7} />
            </Blob>
            {/* The pale muzzle and chin, and the tabby's stripes on its brow and cheek. */}
            <path
              d="M 72.5 56 C 74 50.5 83 49 88 51.5 C 90 55 88.5 61 82.5 62 C 77 62.5 72.5 61 72.5 56 Z"
              fill={paint.light}
            />
            <path
              d="M 55 25.5 Q 56.5 30 55.5 34 M 61 24 Q 62.5 28.5 61.5 32.5 M 48 28.5 Q 50.5 32 50 36 M 52 52 Q 57 53 60 51"
              fill="none"
              stroke={paint.shade}
              strokeWidth={2.2}
              strokeLinecap="round"
            />
            <ellipse cx={72.5} cy={56} rx={3.4} ry={2.1} fill={paint.shade} />
            <Eye x={74} y={45.5} r={4.5} paint={paint} mood={mood} />
            <ellipse cx={88.5} cy={52} rx={2} ry={1.6} fill={paint.ink} />
            {mood === 'happy' ? (
              <path d="M 88 55 Q 88 61 83.5 59.5 Q 83.5 56.5 85.5 55 Z" fill={paint.shade} {...outline(paint)} />
            ) : (
              <path d="M 88 55 Q 87.5 58.5 84.5 58" fill="none" {...outline(paint)} />
            )}
            <path d="M 77 56 L 95 52.5 M 77 58.5 L 95 60.5" fill="none" {...outline(paint, 1.4)} />
          </g>
          {leg(SHOULDERS.x, SHOULDERS.y, 16, legs.frontNear, paint.main, paint.light)}
        </g>
      </g>
      {asleep && (
        <Snore x={frame === 0 ? 78 : 81} y={frame === 0 ? 24 : 18} size={frame === 0 ? 6 : 7.5} paint={paint} />
      )}
    </g>
  );
}
