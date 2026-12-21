import { describe, expect, it } from 'vitest';
import { nextAction, petCaption } from './behavior';

/** A random source that returns these numbers in turn. */
const rolls =
  (...values: number[]) =>
  () =>
    values.shift() ?? 0;

describe('petCaption', () => {
  it('says what the pet is doing: "<PETNAME> is <ACTION>."', () => {
    expect(petCaption('flicker', 'dance')).toBe('FLICKER is dance.');
    expect(petCaption('slirdy', 'tech_basic')).toBe('SLIRDY is tech basic.');
  });
});

describe('nextAction', () => {
  const actions = ['cheer', 'dance', 'default', 'sleeping'];

  it('idles half the time, when the pet has an idle action', () => {
    expect(nextAction(actions, 'dance', rolls(0.2))).toBe('default');
  });

  it('otherwise picks one of its other actions, never the one it is doing', () => {
    expect(nextAction(actions, 'default', rolls(0.7, 0))).toBe('cheer');
    expect(nextAction(actions, 'cheer', rolls(0.7, 0))).toBe('dance');
    expect(nextAction(actions, 'cheer', rolls(0.7, 0.99))).toBe('sleeping');
  });

  it('works with whatever actions a pet has: one, or none named default', () => {
    expect(nextAction(['coding'], 'coding', rolls(0.1))).toBe('coding');
    expect(nextAction(['coding', 'napping'], 'coding', rolls(0.1, 0))).toBe('napping');
    expect(nextAction([], null, rolls(0.5))).toBeNull();
  });
});
