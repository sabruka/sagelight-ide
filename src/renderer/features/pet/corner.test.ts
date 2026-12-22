import { describe, expect, it } from 'vitest';
import type { AgentState } from '@shared/domain';
import { cornerPet, SLEEP_AFTER_MS } from './corner';

const NOW = Date.parse('2026-12-22T10:00:00Z');
const AWAY = NOW - SLEEP_AFTER_MS;
const HERE = NOW - SLEEP_AFTER_MS + 1;

const pet = (agents: readonly AgentState[], lastInputAt: number, clicked = false) =>
  cornerPet({ agents, lastInputAt, now: NOW, clicked });

describe('cornerPet', () => {
  it('idles while the owner is here and nothing runs', () => {
    expect(pet([], NOW)).toEqual({ pose: 'idle', status: 'idle' });
    expect(pet(['idle', 'done', 'ended'], HERE)).toEqual({ pose: 'idle', status: 'idle' });
  });

  it('idles while an agent waits on the owner, and says how many', () => {
    expect(pet(['waiting'], NOW)).toEqual({ pose: 'idle', status: '1 agent waiting on you' });
    expect(pet(['waiting', 'done', 'waiting'], NOW)).toEqual({ pose: 'idle', status: '2 agents waiting on you' });
  });

  it('plays while any agent works, and says how many', () => {
    expect(pet(['done', 'working'], NOW)).toEqual({ pose: 'play', status: '1 agent working' });
    expect(pet(['working', 'waiting', 'working'], NOW)).toEqual({ pose: 'play', status: '2 agents working' });
  });

  it('sleeps once the owner has done nothing for SLEEP_AFTER_MS, waiting agents or not', () => {
    expect(pet([], AWAY)).toEqual({ pose: 'sleep', status: 'asleep' });
    expect(pet(['waiting', 'done'], AWAY - 60_000)).toEqual({ pose: 'sleep', status: 'asleep' });
  });

  it('stays awake while an agent works, however long the owner is away', () => {
    expect(pet(['working'], AWAY - 3_600_000)).toEqual({ pose: 'play', status: '1 agent working' });
  });

  it('plays when clicked, and still says what the agents are doing', () => {
    expect(pet([], NOW, true)).toEqual({ pose: 'play', status: 'playing' });
    expect(pet([], AWAY, true)).toEqual({ pose: 'play', status: 'playing' });
    expect(pet(['working'], NOW, true)).toEqual({ pose: 'play', status: '1 agent working' });
  });
});
