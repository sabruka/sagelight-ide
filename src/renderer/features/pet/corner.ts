import type { AgentState } from '@shared/domain';
import type { PetPose } from './parts';

/** How long the owner leaves the window untouched before the corner pet falls asleep, unless an agent is working. */
export const SLEEP_AFTER_MS = 5 * 60_000;

export interface CornerInput {
  /** What each Workspace Space's Claude is doing. */
  agents: readonly AgentState[];
  /** When the owner last pressed a key, clicked, moved the pointer or scrolled in the window, in epoch ms. */
  lastInputAt: number;
  now: number;
  /** The owner clicked the pet a moment ago. */
  clicked: boolean;
}

export interface CornerPet {
  pose: PetPose;
  /** What the pose says about the work, for the pet's label, such as "2 agents working". */
  status: string;
}

const agents = (count: number) => `${count} agent${count === 1 ? '' : 's'}`;

/**
 * The general state of work, as the corner pet shows it. A click, or any agent working, plays; the owner away for
 * SLEEP_AFTER_MS sleeps; anything else idles, whether agents wait on the owner or nothing runs.
 */
export function cornerPet({ agents: states, lastInputAt, now, clicked }: CornerInput): CornerPet {
  const working = states.filter((state) => state === 'working').length;
  const waiting = states.filter((state) => state === 'waiting').length;
  if (working > 0) return { pose: 'play', status: `${agents(working)} working` };
  if (clicked) return { pose: 'play', status: 'playing' };
  if (now - lastInputAt >= SLEEP_AFTER_MS) return { pose: 'sleep', status: 'asleep' };
  if (waiting > 0) return { pose: 'idle', status: `${agents(waiting)} waiting on you` };
  return { pose: 'idle', status: 'idle' };
}
