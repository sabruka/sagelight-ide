import type { CSSProperties, ReactNode } from 'react';
import { SLACK_SHOWN } from '@shared/domain';
import type { PetId } from '@shared/pets';
import { InlineError } from '../../ui/InlineError';
import { PageHeader } from '../../ui/PageHeader';
import { slackHidden } from '../intake/focus';
import { useIntakeSettings } from '../intake/useIntakeSettings';
import { useIntakeSnapshot } from '../intake/useIntakeSnapshot';
import { useOpenSessions } from '../intake/useOpenSessions';
import { useCurrentPet } from '../pet/current-pet';
import { PetSprite, useFrame, type PetPalette } from '../pet/PetSprite';
import { BOX, SPRITES } from '../pet/sprites';
import { useWorkspaceSnapshot } from '../workspace/workspace-store';
import {
  FACTORY_STEPS,
  factoryScene,
  STEP_NAMES,
  type FactoryScene,
  type FactoryStep,
  type FactoryTask,
  type WorkerActivity,
} from './scene';

/** The stage's own units: it scales to the view's width. */
const WIDTH = 1160;
const HEIGHT = 300;
const RADIUS = 96;
const CENTRE_Y = 130;
const centreX = (step: FactoryStep): number => 116 + FACTORY_STEPS.indexOf(step) * 232;

/** Each task's spot in its area: two columns, up to three rows. */
const CELL = { width: 84, height: 58 };
const COLUMNS = 2;
const CELLS = 6;
const PET = 54;
const BESIDE_BOX = 30;
const PACKAGE = 50;
/** Stage units a carrying pet walks each second. */
const WALK_SPEED = 70;

const PACKAGE_COLOURS: PetPalette = { body: '#c08a52', shade: '#8a5a2b' };

const ACTIVITY: Readonly<Record<WorkerActivity, string>> = {
  carrying: 'an agent is working on it',
  playing: 'a session is open on it',
  'waiting-on-others': 'waiting on someone else',
  idle: 'idle',
};

/** What hovering a task, or a screen reader, says about it: its key, its title and what is happening to it. */
const taskLabel = (task: FactoryTask): string =>
  `${task.name}: ${task.title}, ${
    task.worker !== null ? ACTIVITY[task.worker] : task.step === 'shipped' ? 'shipped' : 'not picked up yet'
  }`;

/**
 * The owner's work as pets in each task's colours, moving through the team's flow: a pet per task at the step it has
 * reached, carrying boxes to the next step while an agent works on it. Tasks nobody has picked up, and shipped ones,
 * are packages.
 */
export function FactoryView() {
  const { state, retry } = useIntakeSnapshot();
  const { sessions } = useOpenSessions();
  const { snapshot: workspace } = useWorkspaceSnapshot();
  const settings = useIntakeSettings();
  const pet = useCurrentPet() ?? 'slime';

  if (state.status === 'error') {
    return (
      <>
        <PageHeader title="Factory" />
        <div className="p-4">
          <InlineError title="Couldn't load the Factory" message={state.message} onRetry={retry} />
        </div>
      </>
    );
  }
  if (state.status === 'loading' || settings === null) {
    return (
      <>
        <PageHeader title="Factory" />
        <p className="p-4 text-meta text-fg-faint">Loading the Factory…</p>
      </>
    );
  }

  // The Slack messages Intake hides stay out of the Factory too.
  const slack = { show: SLACK_SHOWN, threshold: settings.slackThreshold };
  const entries = state.value.entries.filter((entry) => !slackHidden(entry, slack));
  const scene = factoryScene({ entries, spaces: workspace?.spaces ?? [], sessions });
  const count = FACTORY_STEPS.reduce((total, step) => total + scene[step].length, 0);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Factory" meta={count === 1 ? '1 task' : `${count} tasks`} />
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        {count === 0 && (
          <p className="pb-4 text-meta text-fg-faint">
            No work yet. Tickets, PRs and Slack messages in Intake show up here as they move through the flow.
          </p>
        )}
        <Stage scene={scene} pet={pet} />
      </div>
    </div>
  );
}

function Stage({ scene, pet }: { scene: FactoryScene; pet: PetId }) {
  const frame = useFrame();
  return (
    <svg
      role="figure"
      aria-label="Factory floor"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      className="mx-auto block w-full max-w-[1600px] font-sans"
    >
      {/* Every circle first, so a pet walking to the next area passes in front of it. */}
      {FACTORY_STEPS.map((step) => (
        <circle
          key={step}
          cx={centreX(step)}
          cy={CENTRE_Y}
          r={RADIUS}
          className="fill-panel stroke-line"
          strokeWidth={2}
        />
      ))}
      {FACTORY_STEPS.map((step) => (
        <Area key={step} step={step} tasks={scene[step]} pet={pet} frame={frame} />
      ))}
    </svg>
  );
}

interface AreaProps {
  step: FactoryStep;
  tasks: readonly FactoryTask[];
  pet: PetId;
  frame: 0 | 1;
}

/** An area's name under its circle, and its tasks in their cells; past six, five and how many more. */
function Area({ step, tasks, pet, frame }: AreaProps) {
  const shown = tasks.length > CELLS ? tasks.slice(0, CELLS - 1) : tasks;
  const hidden = tasks.slice(shown.length);
  const cells = cellsOf(step, shown.length + (hidden.length > 0 ? 1 : 0));
  return (
    <g role="group" aria-label={STEP_NAMES[step]}>
      <text
        aria-hidden="true"
        x={centreX(step)}
        y={CENTRE_Y + RADIUS + 34}
        textAnchor="middle"
        fontSize={17}
        className="fill-fg-muted font-semibold"
      >
        {STEP_NAMES[step]}
      </text>
      {shown.map((task, index) => (
        <Task key={task.key} task={task} cell={cells[index]!} pet={pet} frame={frame} />
      ))}
      {hidden.length > 0 && (
        <text
          x={cells[shown.length]!.x + CELL.width / 2}
          y={cells[shown.length]!.y + CELL.height / 2 + 7}
          textAnchor="middle"
          fontSize={20}
          className="fill-fg-strong font-semibold"
        >
          <title>{hidden.map(taskLabel).join('\n')}</title>+{hidden.length}
        </text>
      )}
    </g>
  );
}

interface Cell {
  x: number;
  y: number;
}

/** Where `count` tasks sit in a step's circle: centred, two to a row. */
function cellsOf(step: FactoryStep, count: number): Cell[] {
  const rows = Math.ceil(count / COLUMNS);
  const top = CENTRE_Y - (rows * CELL.height) / 2;
  return Array.from({ length: count }, (_, index) => {
    const row = Math.floor(index / COLUMNS);
    const inRow = Math.min(COLUMNS, count - row * COLUMNS);
    const column = index % COLUMNS;
    return { x: centreX(step) - (inRow * CELL.width) / 2 + column * CELL.width, y: top + row * CELL.height };
  });
}

function Task({ task, cell, pet, frame }: { task: FactoryTask; cell: Cell; pet: PetId; frame: 0 | 1 }) {
  const floor = cell.y + CELL.height;
  const label = taskLabel(task);
  if (task.worker === null) {
    return (
      <g role="img" aria-label={label}>
        <title>{label}</title>
        <PetSprite
          sprite={BOX}
          size={PACKAGE}
          palette={PACKAGE_COLOURS}
          x={cell.x + (CELL.width - PACKAGE) / 2}
          y={floor - PACKAGE}
        />
      </g>
    );
  }
  const petX = cell.x + 2;
  const boxX = petX + PET - 8;
  const box = (x: number) => (
    <PetSprite sprite={BOX} size={BESIDE_BOX} palette={PACKAGE_COLOURS} x={x} y={floor - BESIDE_BOX} />
  );
  return (
    <g role="img" aria-label={label}>
      <title>{label}</title>
      {box(boxX)}
      {task.worker === 'carrying' ? (
        <Carrier task={task} pet={pet} frame={frame} from={petX} floor={floor} box={box} />
      ) : (
        <PetSprite
          sprite={SPRITES[pet][task.worker === 'playing' ? 'play' : 'idle'][frame]}
          size={PET}
          palette={task.colour}
          x={petX}
          y={floor - PET}
        />
      )}
    </g>
  );
}

interface CarrierProps {
  task: FactoryTask;
  pet: PetId;
  frame: 0 | 1;
  /** Where the pet stands in its own area. */
  from: number;
  floor: number;
  box: (x: number) => ReactNode;
}

/**
 * A pet walking from its area to the next one and back, turning at each end, with a box waiting by the next area.
 * Shipped is the last area, so a pet in In Review walks there. With reduced motion it stays put (index.css).
 */
function Carrier({ task, pet, frame, from, floor, box }: CarrierProps) {
  const next = FACTORY_STEPS[FACTORY_STEPS.indexOf(task.step) + 1] ?? task.step;
  const drop = centreX(next) - RADIUS - BESIDE_BOX + 10;
  const walk = Math.max(0, drop - PET + 10 - from);
  const style = { '--walk': `${walk}px`, '--walk-time': `${(2 * walk) / WALK_SPEED}s` } as CSSProperties;
  return (
    <>
      {box(drop)}
      <g data-walk style={style}>
        <g data-turn style={{ transformOrigin: `${from + PET / 2}px 0` }}>
          <PetSprite sprite={SPRITES[pet].move[frame]} size={PET} palette={task.colour} x={from} y={floor - PET} />
        </g>
      </g>
    </>
  );
}
