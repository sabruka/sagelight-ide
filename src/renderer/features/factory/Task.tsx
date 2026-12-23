import { useRef, useState, type ReactNode } from 'react';
import type { PetId } from '@shared/pets';
import { Badge } from '../../ui/Badge';
import { HoverCard } from '../../ui/HoverCard';
import { Popover } from '../../ui/Popover';
import { ObjectFigure, paletteOfHue, PetFigure, type ObjectLook, type PetPose } from '../pet/figures';
import {
  BOX,
  boxBeside,
  crewEnds,
  PACKAGE,
  packageIn,
  pairIn,
  PET,
  petIn,
  RADIUS,
  walkOf,
  type Facing,
  type Size,
  type Spot,
} from './layout';
import type { FactoryTask, WorkerActivity } from './scene';
import { useShuttle, type Trip } from './shuttle';

const ACTIVITY: Readonly<Record<WorkerActivity, string>> = {
  carrying: 'an agent is working on it',
  playing: 'a session is open on it',
  'waiting-on-others': 'waiting on someone else',
  idle: 'idle',
};

const POSE: Readonly<Record<WorkerActivity, PetPose>> = {
  carrying: 'move',
  playing: 'play',
  'waiting-on-others': 'idle',
  idle: 'idle',
};

/** How big a load a carrying pet holds out in front of it, and where, from its top-left. */
const LOAD = { size: 22, x: 34, y: 20 };

/** What the task's pets or package are doing. */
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
  /** Its cell's place in its area, from the first: where round the next area its crew piles its loads. */
  slot: number;
  /** This area's centre and the next one's on the floor, between which a carrying crew walks; null in the last area. */
  route: { from: Spot; to: Spot } | null;
  /** The floor's size, which a carrying crew keeps to. */
  floor: Size;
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
 * A task on the floor: its object alone while nobody works on it, else its pets by its object. One pet idles by it; a
 * playing pair stands either side of it, facing it; a carrying crew walks loads of it over to the next area and back.
 * Pointing at any of its pets shows what it is; clicking one opens its actions there, and that pet stands still.
 */
export function Task({ task, pet, frame, cell, slot, route, floor, open, align, onToggle, onClose, menu }: TaskProps) {
  // The pet the owner clicked: its actions open by it.
  const [clicked, setClicked] = useState(0);
  const palette = paletteOfHue(task.hue);
  const holds = (index: number): boolean => open && clicked === index;

  // The first pet is the one the keyboard and screen readers reach; the rest of a crew repeat it for the pointer.
  const button = (index: number, size: number, figure: ReactNode) => (
    <Popover
      open={holds(index)}
      onClose={onClose}
      align={align}
      anchor={
        <HoverCard content={<TaskCard task={task} />} disabled={open}>
          <button
            type="button"
            aria-label={taskLabel(task)}
            aria-haspopup="menu"
            aria-expanded={holds(index)}
            aria-hidden={index > 0 || undefined}
            tabIndex={index > 0 ? -1 : undefined}
            onClick={() => {
              setClicked(index);
              onToggle();
            }}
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
  const object = (at: Spot, look: ObjectLook) => (
    <div
      aria-hidden="true"
      data-task={task.key}
      data-object={look}
      className="absolute"
      style={{ left: at.x, top: at.y }}
    >
      <ObjectFigure look={look} frame={frame} size={BOX} palette={palette} />
    </div>
  );
  const figure = (pose: PetPose, facing: Facing) => (
    <PetFigure pet={pet} pose={pose} frame={frame} size={PET} palette={palette} facing={facing} />
  );
  // A pet standing by its object, which raises over every other area while its actions are open.
  const standing = (index: number, at: Spot, facing: Facing, pose: PetPose) => (
    <div
      key={index}
      data-task={task.key}
      data-pet=""
      data-facing={facing}
      className="pointer-events-auto absolute"
      style={{ left: at.x, top: at.y, zIndex: holds(index) ? 40 : undefined }}
    >
      {button(index, PET, figure(pose, facing))}
    </div>
  );

  if (task.worker === null) {
    const at = packageIn(cell);
    return (
      <div
        data-task={task.key}
        data-object={task.object}
        className="pointer-events-auto absolute"
        style={{ left: at.x, top: at.y, zIndex: open ? 40 : undefined }}
      >
        {button(0, PACKAGE, <ObjectFigure look={task.object} frame={frame} size={PACKAGE} palette={palette} />)}
      </div>
    );
  }

  if (task.worker === 'playing') {
    const { box, pets } = pairIn(cell);
    return (
      <>
        {object(box, task.object)}
        {pets.map(({ at, facing }, index) => standing(index, at, facing, 'play'))}
      </>
    );
  }

  const home = petIn(cell);
  const walk = task.worker === 'carrying' && route ? walkOf(route.from, route.to, slot) : null;
  if (!walk || !route) {
    return (
      <>
        {object(boxBeside(home), task.object)}
        {standing(0, home, 'right', POSE[task.worker])}
      </>
    );
  }

  // Spots in this area's frame, whose origin is its circle's top-left, made floor spots for the walk.
  const origin = { x: route.from.x - RADIUS, y: route.from.y - RADIUS };
  const onFloor = ({ x, y }: Spot): Spot => ({ x: x + origin.x, y: y + origin.y });
  const bounds = { left: 0, top: 0, right: floor.width - PET, bottom: floor.height - PET };
  const load = task.carried ?? task.object;
  return (
    <>
      {object(boxBeside(home), task.object)}
      {object(walk.box, load)}
      {Array.from({ length: task.crew }, (_, index) => {
        const ends = crewEnds(home, walk, index);
        const trip: Trip = {
          key: task.key,
          index,
          crew: task.crew,
          from: onFloor(ends.from),
          to: onFloor(ends.to),
          bounds,
          origin,
        };
        return (
          <Walking key={index} taskKey={task.key} trip={trip} held={holds(index)}>
            {button(
              index,
              PET,
              <span data-figure="" className="relative flex">
                {figure('move', 'right')}
                <span data-load="" className="absolute" style={{ left: LOAD.x, top: LOAD.y }}>
                  <ObjectFigure look={load} frame={frame} size={LOAD.size} palette={palette} />
                </span>
              </span>,
            )}
          </Walking>
        );
      })}
    </>
  );
}

/** A carrying pet, placed by the shuttle loop rather than by React; it raises over every area while its actions are open. */
function Walking({
  taskKey,
  trip,
  held,
  children,
}: {
  taskKey: string;
  trip: Trip;
  held: boolean;
  children: ReactNode;
}) {
  const element = useRef<HTMLDivElement>(null);
  useShuttle(element, trip);
  return (
    <div
      ref={element}
      data-task={taskKey}
      data-pet=""
      data-walking=""
      data-held={held || undefined}
      className="pointer-events-auto absolute"
      style={{ zIndex: held ? 40 : undefined }}
    >
      {children}
    </div>
  );
}

/** What hovering a task shows at once: its key, where it stands, its title, and what its pets are doing. */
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
