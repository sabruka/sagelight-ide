// The slime, side-on and facing right: a glossy round blob with a curl on top, noodly arms and two tiny feet.

import {
  Eye,
  GROUND,
  Limb,
  outline,
  scaleAbout,
  Snore,
  squashAt,
  Tube,
  type DrawingProps,
  type Mood,
  type Palette,
  type PetPose,
} from './parts';

type Point = readonly [x: number, y: number];

/** An arm bends from its shoulder towards `elbow` and ends at `hand`. */
interface Arm {
  elbow: Point;
  hand: Point;
}

/** How the slime holds itself in one frame. */
interface Stance {
  /** Lifts the whole slime off the floor: negative is up. */
  lift: number;
  /** Below 1 squashes, above 1 stretches. */
  squash: number;
  near: Arm;
  far: Arm;
  /** How far forward each foot steps from where it stands: near, then far. */
  steps: readonly [number, number];
  mood: Mood;
  /** The curl's sway, in degrees about its root: negative leans it back. */
  curl: number;
}

const REST: Stance = {
  lift: 0,
  squash: 1,
  near: { elbow: [66, 90], hand: [76, 86] },
  far: { elbow: [84, 80], hand: [80, 83] },
  steps: [0, 0],
  mood: 'calm',
  curl: 0,
};

/** Puddled on the floor with its arms tucked in front. */
const ASLEEP: Stance = {
  ...REST,
  squash: 0.8,
  near: { elbow: [62, 92], hand: [72, 88] },
  far: { elbow: [80, 86], hand: [83, 88] },
  mood: 'asleep',
  curl: -14,
};

const STANCES: Readonly<Record<PetPose, readonly [Stance, Stance]>> = {
  idle: [REST, { ...REST, squash: 0.95, near: { elbow: [66, 89], hand: [77, 84] }, curl: -6 }],
  move: [
    {
      ...REST,
      near: { elbow: [76, 88], hand: [92, 78] },
      far: { elbow: [90, 78], hand: [93, 69] },
      steps: [5, -3],
      curl: -10,
    },
    {
      ...REST,
      lift: -2,
      squash: 1.03,
      near: { elbow: [76, 86], hand: [92, 75] },
      far: { elbow: [90, 76], hand: [93, 66] },
      steps: [-3, 5],
      curl: -4,
    },
  ],
  play: [
    { ...REST, lift: -8, squash: 1.05, near: { elbow: [108, 86], hand: [94, 42] }, mood: 'happy', curl: 18 },
    { ...REST, squash: 0.92, near: { elbow: [86, 78], hand: [92, 89] }, curl: -12 },
  ],
  sleep: [ASLEEP, { ...ASLEEP, squash: 0.85, curl: -10 }],
};

const NEAR_SHOULDER: Point = [58, 80];
const FAR_SHOULDER: Point = [78, 74];
const BODY =
  'M 20 91 C 11 91 10 85 14 81 C 17 77 16 70 16 63 C 17 42 33 28 51 28 C 71 28 86 44 86 63 C 86 71 85 77 88 81 C 92 85 90 91 81 91 Z';
/** The curl on top: rising from the crown and curling forward over itself. */
const CURL = 'M 49 33 C 47 23 52 15 60 15.5 C 66 16 67 23 62 24.5 C 58.5 25.5 57 22 59.5 20.5';

/** A thin, bendy arm ending in a round hand. */
function Noodle({ shoulder, arm, hand, paint }: { shoulder: Point; arm: Arm; hand: string; paint: Palette }) {
  return (
    <g>
      <Tube
        d={`M ${shoulder.join(' ')} Q ${arm.elbow.join(' ')} ${arm.hand.join(' ')}`}
        width={2.4}
        fill={hand}
        paint={paint}
      />
      <circle cx={arm.hand[0]} cy={arm.hand[1]} r={4.4} fill={hand} {...outline(paint)} />
    </g>
  );
}

export function Slime({ pose, frame, paint }: DrawingProps) {
  const { lift, squash, near, far, steps, mood, curl } = STANCES[pose][frame];
  const foot = (heel: number, fill: string) => (
    <Limb x={heel} y={GROUND - 4.5} length={8} width={9} angle={-90} fill={fill} paint={paint} />
  );
  return (
    <g>
      <g transform={`translate(0 ${lift})`}>
        {foot(34 + steps[1], paint.shade)}
        {foot(54 + steps[0], paint.main)}
        <g transform={squashAt(50, squash)}>
          <Noodle shoulder={FAR_SHOULDER} arm={far} hand={paint.shade} paint={paint} />
          <Tube d={CURL} width={5} fill={paint.main} paint={paint} transform={`rotate(${curl} 50 31)`} />
          {/* The jelly: shaded round its lower rim, lit towards its crown, glossy on its back, with a bubble inside. */}
          <path d={BODY} fill={paint.shade} {...outline(paint)} />
          <path d={BODY} fill={paint.main} transform={scaleAbout(50, 28, 0.95, 0.9)} />
          <ellipse cx={38} cy={49} rx={19} ry={13.5} fill={paint.light} transform="rotate(-28 38 49)" />
          <path
            d="M 23 60 Q 23.5 47 32 39.5"
            fill="none"
            stroke={paint.shine}
            strokeWidth={3.4}
            strokeLinecap="round"
          />
          <circle cx={21.8} cy={67} r={1.8} fill={paint.shine} />
          <circle cx={40} cy={76} r={2.6} fill={paint.light} />
          <circle cx={40.8} cy={75.2} r={0.9} fill={paint.shine} />
          <circle cx={46} cy={81} r={1.5} fill={paint.light} />
          <ellipse cx={64} cy={64} rx={4.5} ry={2.6} fill={paint.shade} />
          <Eye x={71} y={56} r={4.8} paint={paint} mood={mood} />
          {mood === 'happy' && <path d="M 75 64 Q 79 73 83 64 Z" fill={paint.shade} {...outline(paint)} />}
          {mood === 'calm' && <path d="M 76 65 Q 79.5 69 83 65" fill="none" {...outline(paint)} />}
          {mood === 'asleep' && <ellipse cx={79.5} cy={66} rx={1.8} ry={2.2} fill={paint.shade} {...outline(paint)} />}
          <Noodle shoulder={NEAR_SHOULDER} arm={near} hand={paint.main} paint={paint} />
        </g>
      </g>
      {pose === 'sleep' && (
        <Snore x={frame === 0 ? 78 : 81} y={frame === 0 ? 36 : 30} size={frame === 0 ? 6 : 7.5} paint={paint} />
      )}
    </g>
  );
}
