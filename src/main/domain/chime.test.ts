import { describe, expect, it } from 'vitest';
import type { AgentState, WorkspaceSnapshot } from '@shared/domain';
import { chimeFor } from './chime';

const snap = (...agents: AgentState[]): WorkspaceSnapshot =>
  ({ spaces: agents.map((agent, i) => ({ id: `sp-${i}`, agent })) }) as unknown as WorkspaceSnapshot;

describe('chimeFor', () => {
  it('chimes Done when a Space turns Done, and Needs you when one turns Waiting', () => {
    expect(chimeFor(snap('working'), snap('done'))).toBe('done');
    expect(chimeFor(snap('working'), snap('waiting'))).toBe('waiting');
    expect(chimeFor(snap('done'), snap('waiting'))).toBe('waiting');
  });

  it('makes one chime for several Spaces at once, Needs you over Done', () => {
    expect(chimeFor(snap('working', 'working'), snap('done', 'waiting'))).toBe('waiting');
    expect(chimeFor(snap('working', 'working'), snap('done', 'done'))).toBe('done');
  });

  it('stays quiet when nothing turned Done or Waiting, or on the first look', () => {
    expect(chimeFor(snap('done', 'waiting'), snap('done', 'waiting'))).toBeNull();
    expect(chimeFor(snap('idle'), snap('working'))).toBeNull();
    expect(chimeFor(snap('done'), snap('ended'))).toBeNull();
    expect(chimeFor(null, snap('done', 'waiting'))).toBeNull();
  });

  it('chimes for a Space that arrives already waiting', () => {
    expect(chimeFor(snap(), snap('waiting'))).toBe('waiting');
  });
});
