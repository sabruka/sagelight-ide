import type { AgentState } from '@shared/domain';
import type { Tone } from '../../ui/tone';

/** How a Space's Claude reads in the Spaces list. Only Working and Needs you call for a glance. */
export const AGENT_STATE: Record<AgentState, { label: string; tone: Tone; pulse: boolean }> = {
  idle: { label: 'Idle', tone: 'neutral', pulse: false },
  working: { label: 'Working', tone: 'info', pulse: true },
  waiting: { label: 'Needs you', tone: 'warn', pulse: false },
  done: { label: 'Done', tone: 'good', pulse: false },
  ended: { label: 'Ended', tone: 'neutral', pulse: false },
};
