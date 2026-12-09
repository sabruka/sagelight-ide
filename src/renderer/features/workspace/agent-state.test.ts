import { describe, expect, it } from 'vitest';
import type { AgentState, WorkspaceSnapshot } from '@shared/domain';
import { AGENT_STATE, unseenDone } from './agent-state';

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

describe('unseenDone', () => {
  const snap = (...spaces: [string, AgentState][]): WorkspaceSnapshot => ({
    spaces: spaces.map(([id, agent]) => ({ id, name: id, folder: '/f', agent, resumable: true, tabs: [] })),
  });
  const none: ReadonlySet<string> = new Set();

  it('counts a Space that turns Done while the owner looks elsewhere', () => {
    expect([
      ...unseenDone(none, snap(['a', 'working'], ['b', 'idle']), snap(['a', 'done'], ['b', 'idle']), false),
    ]).toEqual(['a']);
  });

  it('keeps counting it across later snapshots until the owner looks', () => {
    const unseen = new Set(['a']);
    expect(unseenDone(unseen, snap(['a', 'done']), snap(['a', 'done'], ['b', 'working']), false)).toBe(unseen);
    expect([...unseenDone(unseen, snap(['a', 'done']), snap(['a', 'done']), true)]).toEqual([]);
  });

  it('does not count a Space that finishes while the owner looks', () => {
    expect([...unseenDone(none, snap(['a', 'working']), snap(['a', 'done']), true)]).toEqual([]);
  });

  it('drops a Space that leaves Done or closes', () => {
    const unseen = new Set(['a', 'b']);
    expect([...unseenDone(unseen, snap(['a', 'done'], ['b', 'done']), snap(['a', 'working']), false)]).toEqual([]);
  });

  it('ignores Spaces already Done in the first snapshot', () => {
    expect([...unseenDone(none, null, snap(['a', 'done']), false)]).toEqual([]);
  });
});
