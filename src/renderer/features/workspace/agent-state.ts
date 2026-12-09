import type { AgentState, WorkspaceSnapshot } from '@shared/domain';
import type { Tone } from '../../ui/tone';

/** How a Space's Claude reads in the Spaces list. Only Working and Needs you call for a glance. */
export const AGENT_STATE: Record<AgentState, { label: string; tone: Tone; pulse: boolean }> = {
  idle: { label: 'Idle', tone: 'neutral', pulse: false },
  working: { label: 'Working', tone: 'info', pulse: true },
  waiting: { label: 'Needs you', tone: 'warn', pulse: false },
  done: { label: 'Done', tone: 'good', pulse: false },
  ended: { label: 'Ended', tone: 'neutral', pulse: false },
};

/**
 * The Spaces whose Claude finished since the owner last looked at the Workspace. Looking clears them all; a Space
 * counts once it turns Done while the owner looks elsewhere, and stops counting when it leaves Done or closes. The
 * first snapshot has no before, so Spaces already Done at launch do not count.
 */
export function unseenDone(
  unseen: ReadonlySet<string>,
  before: WorkspaceSnapshot | null,
  after: WorkspaceSnapshot,
  looking: boolean,
): ReadonlySet<string> {
  if (looking) return unseen.size === 0 ? unseen : new Set();
  const was = new Map(before?.spaces.map((space) => [space.id, space.agent]));
  const next = new Set<string>();
  for (const space of after.spaces) {
    if (space.agent !== 'done') continue;
    if (unseen.has(space.id) || (before !== null && was.get(space.id) !== 'done')) next.add(space.id);
  }
  return next.size === unseen.size && [...next].every((id) => unseen.has(id)) ? unseen : next;
}
