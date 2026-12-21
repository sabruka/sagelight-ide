// The slime, side-on and facing right: a glossy round blob with a curl on top, noodly arms and two tiny feet.

import {
  Eye,
  GROUND,
  Limb,
  outline,
  scaleAbout,
  squashAt,
  Tube,
  type DrawingProps,
  type Paint,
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
  /** Eyes shut in a smile, mouth open. */
  happy: boolean;
}

const REST: Stance = {
  lift: 0,
  squash: 1,
  near: { elbow: [66, 90], hand: [76, 86] },
  far: { elbow: [84, 80], hand: [80, 83] },
  steps: [0, 0],
  happy: false,
};

const STANCES: Readonly<Record<PetPose, readonly [Stance, Stance]>> = {
  idle: [REST, { ...REST, squash: 0.95, near: { elbow: [66, 89], hand: [77, 84] } }],
  move: [
    { ...REST, near: { elbow: [76, 88], hand: [92, 78] }, far: { elbow: [90, 78], hand: [93, 69] }, steps: [5, -3] },
    {
      ...REST,
      lift: -2,
      squash: 1.03,
      near: { elbow: [76, 86], hand: [92, 75] },
      far: { elbow: [90, 76], hand: [93, 66] },
      steps: [-3, 5],
    },
  ],
  play: [
    { ...REST, lift: -8, squash: 1.05, near: { elbow: [108, 86], hand: [94, 42] }, happy: true },
    { ...REST, squash: 0.92, near: { elbow: [86, 78], hand: [92, 89] } },
  ],
};

const NEAR_SHOULDER: Point = [58, 80];
const FAR_SHOULDER: Point = [78, 74];
const BODY =
  'M 20 91 C 11 91 10 85 14 81 C 17 77 16 70 16 63 C 18 44 31 30 46 27 C 45 22 42 18 37 15 C 48 13 55 20 56 27 C 74 30 86 45 86 63 C 86 71 85 77 88 81 C 92 85 90 91 81 91 Z';

/** A thin, bendy arm ending in a round hand. */
function Noodle({ shoulder, arm, hand, paint }: { shoulder: Point; arm: Arm; hand: string; paint: Paint }) {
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
  const { lift, squash, near, far, steps, happy } = STANCES[pose][frame];
  const foot = (heel: number, fill: string) => (
    <Limb x={heel} y={GROUND - 4.5} length={8} width={9} angle={-90} fill={fill} paint={paint} />
  );
  return (
    <g transform={`translate(0 ${lift})`}>
      {foot(34 + steps[1], paint.shade)}
      {foot(54 + steps[0], paint.body)}
      <g transform={squashAt(50, squash)}>
        <Noodle shoulder={FAR_SHOULDER} arm={far} hand={paint.shade} paint={paint} />
        {/* The body, shaded round its lower rim, with a shine on its back. */}
        <path d={BODY} fill={paint.shade} {...outline(paint)} />
        <path d={BODY} fill={paint.body} transform={scaleAbout(48, 15, 0.95, 0.9)} />
        <path d="M 22 62 Q 23 48 32 40" fill="none" stroke={paint.shade} strokeWidth={3.4} strokeLinecap="round" />
        <circle cx={21.5} cy={70} r={1.9} fill={paint.shade} />
        <ellipse cx={64} cy={64} rx={4.5} ry={2.6} fill={paint.shade} />
        <Eye x={71} y={56} r={4.8} paint={paint} happy={happy} />
        {happy ? (
          <path d="M 75 64 Q 79 73 83 64 Z" fill={paint.shade} {...outline(paint)} />
        ) : (
          <path d="M 76 65 Q 79.5 69 83 65" fill="none" {...outline(paint)} />
        )}
        <Noodle shoulder={NEAR_SHOULDER} arm={near} hand={paint.body} paint={paint} />
      </g>
    </g>
  );
}
