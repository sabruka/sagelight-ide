import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { SLACK_SHOWN, type IntakeEntry, type IntakeItem, type OpenSessions } from '@shared/domain';
import {
  DEFAULT_FACTORY_LAYOUT,
  FACTORY_STEPS,
  type FactoryLayout,
  type FactoryPoint,
  type FactoryStep,
} from '@shared/factory';
import type { PetId } from '@shared/pets';
import type { ViewId, ViewProps } from '../../shell/navigation';
import { Button } from '../../ui/Button';
import { HoverCard } from '../../ui/HoverCard';
import { InlineError } from '../../ui/InlineError';
import { PageHeader } from '../../ui/PageHeader';
import { slackHidden } from '../intake/focus';
import { useItemActions } from '../intake/item-actions';
import { moreActions, parentResume, primaryAction } from '../intake/item-launch';
import { showInIntake } from '../intake/show-in-intake';
import { useIntakeSettings } from '../intake/useIntakeSettings';
import { useIntakeSnapshot } from '../intake/useIntakeSnapshot';
import { useOpenSessions } from '../intake/useOpenSessions';
import { useCurrentPet } from '../pet/current-pet';
import { useFrame } from '../pet/figures';
import { useWorkspaceSnapshot } from '../workspace/workspace-store';
import { LABEL, MORE, planFloor, pointAt, type AreaPlan, type Size, type Slot, type Spot } from './layout';
import { factoryScene, STEP_NAMES, type FactoryScene, type FactoryTask } from './scene';
import { Task, taskLabel } from './Task';
import { TaskMenu, type Member } from './TaskMenu';
import { isDefaultLayout, useFactoryLayout } from './useFactoryLayout';

/**
 * The owner's work as pets in each task's colours, moving through the team's flow: each task at the step it has
 * reached, as what its pets work on there (materials, a box, a bug's face; a package when its kind is unknown), with a
 * pet by it, a pair playing with it, or a crew carrying it on to the next step while an agent works on it. Clicking
 * any of it offers what its row in Intake offers. The areas sit where the owner dragged them.
 */
export function FactoryView({ navigate }: ViewProps) {
  const { state, retry } = useIntakeSnapshot();
  const { sessions, recheck } = useOpenSessions();
  const { snapshot: workspace } = useWorkspaceSnapshot();
  const settings = useIntakeSettings();
  const placed = useFactoryLayout();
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
  if (state.status === 'loading' || settings === null || placed.layout === null) {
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
  const { layout, save } = placed;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Factory" meta={count === 1 ? '1 task' : `${count} tasks`}>
        <Button
          icon="undo"
          title="Put every area back where it starts"
          disabled={isDefaultLayout(layout)}
          onClick={() => save(DEFAULT_FACTORY_LAYOUT)}
        >
          Reset layout
        </Button>
      </PageHeader>
      {placed.error !== null && (
        <div className="px-6 pt-4">
          <InlineError title="Couldn't save the layout" message={placed.error} onDismiss={placed.dismissError} />
        </div>
      )}
      {count === 0 && (
        <p className="px-6 pt-4 text-meta text-fg-faint">
          No work yet. Tickets, PRs and Slack messages in Intake show up here as they move through the flow.
        </p>
      )}
      <Floor
        scene={scene}
        pet={pet}
        layout={layout}
        onLayout={save}
        items={state.value.entries.map((entry) => entry.item)}
        sessions={sessions}
        recheck={recheck}
        jiraSite={settings.jiraSite}
        navigate={navigate}
      />
    </div>
  );
}

/** The element's size, kept current as the window resizes; null until it is laid out. */
function useSize(ref: RefObject<HTMLElement | null>): Size | null {
  const [size, setSize] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

interface FloorProps {
  scene: FactoryScene;
  pet: PetId;
  layout: FactoryLayout;
  /** Keeps a new layout: an area dropped somewhere new. */
  onLayout: (layout: FactoryLayout) => void;
  /** Every item in Intake, for each row's primary (a ticket's PR to merge). */
  items: readonly IntakeItem[];
  sessions: OpenSessions;
  recheck: () => void;
  jiraSite: string | null;
  navigate: (view: ViewId) => void;
}

/** An area dragged by its name: which, its radius, where the pointer holds it from its centre, and where it is now. */
interface Drag {
  step: FactoryStep;
  radius: number;
  grip: Spot;
  floor: DOMRect;
  /** Null until the pointer moves. */
  point: FactoryPoint | null;
}

/** The pointer handlers that drag an area by its name. */
type Grip = Pick<JSX.IntrinsicElements['span'], 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel'>;

/**
 * The floor: every area's circle, then each area's name and tasks, at the layout's spots. Dragging an area's name
 * moves it, and its circle and tasks, live; it stays where it is dropped.
 */
function Floor({ scene, pet, layout, onLayout, items, sessions, recheck, jiraSite, navigate }: FloorProps) {
  const floor = useRef<HTMLDivElement>(null);
  const size = useSize(floor);
  const frame = useFrame();
  const [drag, setDrag] = useState<Drag | null>(null);
  // The task whose actions are open, by key.
  const [menu, setMenu] = useState<string | null>(null);
  const actions = useItemActions({ recheck });

  /** Each entry with its row's actions. A ticket leads its task, and its PRs send Review Comments to its session. */
  const membersOf = (task: FactoryTask): Member[] => {
    const [first] = task.members;
    const ticket = first?.item.kind === 'jira' ? first : null;
    const ticketPrimary = ticket && primaryAction(ticket.item, items, sessions, ticket.addedAt);
    const parent = ticket && parentResume(ticket.item, ticketPrimary);
    return task.members.map((entry) => {
      const primary =
        entry === ticket ? ticketPrimary : primaryAction(entry.item, items, sessions, entry.addedAt, parent);
      const more = primary
        ? moreActions(entry.item, primary, entry.addedAt, jiraSite, sessions[entry.item.id] ?? [])
        : [];
      return { entry, primary, more };
    });
  };

  /** Closing a task's actions drops what they asked: a folder Start found goes, as if the owner said No. */
  const closeMenu = () => {
    const { open } = actions;
    const entry = FACTORY_STEPS.flatMap((step) => scene[step])
      .flatMap((task) => task.members)
      .find((member) => member.item.id === open?.itemId);
    if (open?.panel.kind === 'launch' && entry) actions.actions.confirmLaunch(entry, open.panel.plan, 'no');
    else actions.actions.closePanel();
    actions.actions.dismissNotice();
    setMenu(null);
  };
  const toggleMenu = (key: string) => {
    const opening = menu !== key;
    closeMenu();
    if (opening) setMenu(key);
  };
  const show = (entry: IntakeEntry) => {
    showInIntake(entry.item.id);
    navigate('intake');
  };

  /** Where the pointer puts the dragged area's centre: it keeps hold of the spot it took. */
  const dropAt = (event: PointerEvent, { radius, grip, floor: box }: Drag, floorSize: Size): FactoryPoint =>
    pointAt({ x: event.clientX - box.left + grip.x, y: event.clientY - box.top + grip.y }, floorSize, radius);

  const gripOf = (step: FactoryStep, { centre, radius }: AreaPlan): Grip => ({
    onPointerDown: (event) => {
      if (event.button !== 0 || !floor.current) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      const box = floor.current.getBoundingClientRect();
      const grip = { x: centre.x - (event.clientX - box.left), y: centre.y - (event.clientY - box.top) };
      setDrag({ step, radius, grip, floor: box, point: null });
    },
    onPointerMove: (event) => {
      if (!size) return;
      setDrag((held) => (held?.step === step ? { ...held, point: dropAt(event, held, size) } : held));
    },
    onPointerUp: (event) => {
      if (drag?.step !== step || !size) return;
      // A press that never moved is no drag, and keeps nothing.
      if (drag.point) onLayout({ ...layout, [step]: dropAt(event, drag, size) });
      setDrag(null);
    },
    onPointerCancel: () => setDrag(null),
  });

  const shown = drag?.point ? { ...layout, [drag.step]: drag.point } : layout;
  const plans = size && planFloor(scene, shown, size);
  return (
    <div
      ref={floor}
      role="figure"
      aria-label="Factory floor"
      data-popover-bounds
      className="relative mx-6 my-4 min-h-0 flex-1"
    >
      {/* Every circle first, so a pet walking to the next area passes in front of it. */}
      {plans &&
        FACTORY_STEPS.map((step) => {
          const { centre, radius } = plans[step];
          return (
            <div
              key={step}
              aria-hidden="true"
              className="absolute rounded-full border-2 border-line bg-panel"
              style={{ left: centre.x - radius, top: centre.y - radius, width: 2 * radius, height: 2 * radius }}
            />
          );
        })}
      {size &&
        plans &&
        FACTORY_STEPS.map((step) => {
          const plan = plans[step];
          const { centre, radius } = plan;
          return (
            <Area
              key={step}
              step={step}
              tasks={scene[step]}
              plan={plan}
              dragging={drag?.step === step}
              grip={gripOf(step, plan)}
              task={(task, slot) => (
                <Task
                  key={task.key}
                  task={task}
                  pet={pet}
                  frame={frame}
                  slot={slot}
                  scale={plan.scale}
                  origin={{ x: centre.x - radius, y: centre.y - radius }}
                  floor={size}
                  open={menu === task.key}
                  align={centre.x > size.width / 2 ? 'end' : 'start'}
                  onToggle={() => toggleMenu(task.key)}
                  onClose={closeMenu}
                  menu={
                    menu === task.key && (
                      <TaskMenu task={task} members={membersOf(task)} actions={actions} onShow={show} />
                    )
                  }
                />
              )}
            />
          );
        })}
    </div>
  );
}

interface AreaProps {
  step: FactoryStep;
  tasks: readonly FactoryTask[];
  plan: AreaPlan;
  /** Its name is being dragged. */
  dragging: boolean;
  grip: Grip;
  /** Draws a task in its place in the area. */
  task: (task: FactoryTask, slot: Slot) => ReactNode;
}

/**
 * An area around its circle: its tasks in their places, and past as many as fit, how many more; and its name under the
 * circle, which drags it. Only those take the pointer, so a pet walking past the area's corners still can.
 */
function Area({ step, tasks, plan, dragging, grip, task }: AreaProps) {
  const { centre, radius, scale, slots, more } = plan;
  const hidden = tasks.slice(slots.length);
  return (
    <div
      role="group"
      aria-label={STEP_NAMES[step]}
      className="pointer-events-none absolute"
      style={{
        left: centre.x - radius,
        top: centre.y - radius,
        width: 2 * radius,
        height: 2 * radius + LABEL.gap + LABEL.height,
      }}
    >
      {slots.map((slot, index) => task(tasks[index]!, slot))}
      {more && (
        <div
          className="pointer-events-auto absolute flex items-center justify-center"
          style={{ left: more.x, top: more.y, width: MORE.width * scale, height: MORE.height * scale }}
        >
          <HoverCard
            content={
              <ul className="grid gap-0.5">
                {hidden.map((hiddenTask) => (
                  <li key={hiddenTask.key}>{taskLabel(hiddenTask)}</li>
                ))}
              </ul>
            }
          >
            <span
              tabIndex={0}
              aria-label={`${hidden.length} more`}
              className="rounded px-1 font-semibold text-fg-strong outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              style={{ fontSize: Math.max(14, Math.round(20 * scale)) }}
            >
              +{hidden.length}
            </span>
          </HoverCard>
        </div>
      )}
      <div
        className="absolute inset-x-0 flex justify-center"
        style={{ top: 2 * radius + LABEL.gap, height: LABEL.height }}
      >
        <span
          {...grip}
          title="Drag to move this area"
          className={`pointer-events-auto touch-none px-1 text-[15px] leading-6 font-semibold whitespace-nowrap text-fg-muted select-none ${dragging ? 'cursor-grabbing text-fg-strong' : 'cursor-grab hover:text-fg-strong'}`}
        >
          {STEP_NAMES[step]}
        </span>
      </div>
    </div>
  );
}
