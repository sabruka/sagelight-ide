import type { CSSProperties, ReactNode } from 'react';
import type { PetId } from '@shared/pets';
import { Badge } from '../../ui/Badge';
import { HoverCard } from '../../ui/HoverCard';
import { Popover } from '../../ui/Popover';
import { PackageFigure, paletteOfHue, PetFigure } from '../pet/figures';
import { BOX, boxBeside, PACKAGE, packageIn, PET, petIn, walkOf, type Spot } from './layout';
import type { FactoryTask, WorkerActivity } from './scene';

/** Pixels a carrying pet walks each second. */
const WALK_SPEED = 70;

const ACTIVITY: Readonly<Record<WorkerActivity, string>> = {
  carrying: 'an agent is working on it',
  playing: 'a session is open on it',
  'waiting-on-others': 'waiting on someone else',
  idle: 'idle',
};

/** What the task's pet or package is doing. */
const activityOf = (task: FactoryTask): string =>
  task.worker !== null ? ACTIVITY[task.worker] : task.step === 'shipped' ? 'shipped' : 'not picked up yet';

/** What a screen reader says about a task: its key, its title and what is happening to it. */
export const taskLabel = (task: FactoryTask): string => `${task.name}: ${task.title}, ${activityOf(task)}`;

interface TaskProps {
  task: FactoryTask;
  pet: PetId;
  frame: 0 | 1;
  /** Its cell's top-left in its area. */
  cell: Spot;
  /** This area's centre and the next one's, which a carrying pet walks to; null in the last area. */
  route: { from: Spot; to: Spot } | null;
  /** Its actions are open. */
  open: boolean;
  /** Which way its actions open: to the left on the floor's right half, so they stay on the floor. */
  align: 'start' | 'end';
  onToggle: () => void;
  onClose: () => void;
  /** Its actions. */
  menu: ReactNode;
}

/**
 * A task on the floor: a package, or a pet beside its box. Pointing at it or focusing it shows what it is; clicking
 * it opens its actions. A carrying pet walks a box over to the next area and back, and stands still while the owner
 * points at it or has its actions open.
 */
export function Task({ task, pet, frame, cell, route, open, align, onToggle, onClose, menu }: TaskProps) {
  const button = (size: number, figure: ReactNode) => (
    <Popover
      open={open}
      onClose={onClose}
      align={align}
      anchor={
        <HoverCard content={<TaskCard task={task} />} disabled={open}>
          <button
            type="button"
            aria-label={taskLabel(task)}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={onToggle}
            className="relative flex cursor-pointer rounded outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            style={{ width: size, height: size }}
          >
            {figure}
          </button>
        </HoverCard>
      }
    >
      {menu}
    </Popover>
  );
  // An open task's actions show over every other area.
  const raised = open ? 40 : undefined;

  if (task.worker === null) {
    const at = packageIn(cell);
    return (
      <div className="pointer-events-auto absolute" style={{ left: at.x, top: at.y, zIndex: raised }}>
        {button(PACKAGE, <PackageFigure size={PACKAGE} />)}
      </div>
    );
  }

  const at = petIn(cell);
  const figure = (facing: 'left' | 'right') => (
    <PetFigure
      pet={pet}
      pose={task.worker === 'carrying' ? 'move' : task.worker === 'playing' ? 'play' : 'idle'}
      frame={frame}
      size={PET}
      palette={paletteOfHue(task.hue)}
      facing={facing}
    />
  );
  const walking = task.worker === 'carrying' && route ? walkOf(route.from, route.to, at) : null;
  // index.css walks it there and back.
  const style = {
    left: at.x,
    top: at.y,
    zIndex: raised,
    ...(walking && {
      '--to-x': `${walking.to.x}px`,
      '--to-y': `${walking.to.y}px`,
      '--walk-time': `${Math.max((2 * walking.distance) / WALK_SPEED, 1)}s`,
    }),
  } as CSSProperties;
  return (
    <>
      <Box at={boxBeside(at)} />
      {walking && <Box at={walking.box} />}
      <div
        data-walk={walking ? '' : undefined}
        data-held={open || undefined}
        className="pointer-events-auto absolute"
        style={style}
      >
        {button(
          PET,
          walking ? (
            <>
              <span data-facing="out" className="flex">
                {figure(walking.facing)}
              </span>
              <span data-facing="back" className="absolute inset-0 flex">
                {figure(walking.facing === 'right' ? 'left' : 'right')}
              </span>
            </>
          ) : (
            figure('right')
          ),
        )}
      </div>
    </>
  );
}

function Box({ at }: { at: Spot }) {
  return (
    <div aria-hidden="true" className="absolute" style={{ left: at.x, top: at.y }}>
      <PackageFigure size={BOX} />
    </div>
  );
}

/** What hovering a task shows at once: its key, where it stands, its title, and what its pet is doing. */
function TaskCard({ task }: { task: FactoryTask }) {
  return (
    <div className="grid max-w-72 gap-1">
      <div className="flex items-center gap-2">
        <span className="font-mono text-micro text-fg-muted">{task.name}</span>
        {task.status && <Badge>{task.status}</Badge>}
      </div>
      <p className="text-meta text-fg-strong">{task.title}</p>
      <p className="text-micro text-fg-muted first-letter:uppercase">{activityOf(task)}</p>
    </div>
  );
}
