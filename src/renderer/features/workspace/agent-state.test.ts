import { describe, expect, it } from 'vitest';
import { AGENT_STATE } from './agent-state';

describe('AGENT_STATE', () => {
  it('names each state and gives only the ones that need the owner a tone that draws the eye', () => {
    expect(AGENT_STATE).toEqual({
      idle: { label: 'Idle', tone: 'neutral', pulse: false },
      working: { label: 'Working', tone: 'info', pulse: true },
      waiting: { label: 'Needs you', tone: 'warn', pulse: false },
      done: { label: 'Done', tone: 'good', pulse: false },
      ended: { label: 'Ended', tone: 'neutral', pulse: false },
    });
  });
});
