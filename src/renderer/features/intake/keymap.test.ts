import { describe, expect, it } from 'vitest';
import { commandForKey, titleWithShortcut } from './keymap';

const press = (key: string, modifiers: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean }> = {}) =>
  commandForKey({ key, metaKey: false, ctrlKey: false, altKey: false, editing: false, ...modifiers });

describe('Intake keyboard map', () => {
  it('maps every documented key to its command', () => {
    expect({
      j: press('j'),
      k: press('k'),
      down: press('ArrowDown'),
      up: press('ArrowUp'),
      space: press(' '),
      u: press('u'),
      d: press('d'),
      p: press('p'),
      s: press('s'),
      m: press('m'),
      enter: press('Enter'),
      o: press('o'),
      r: press('r'),
    }).toEqual({
      j: 'next',
      k: 'previous',
      down: 'next',
      up: 'previous',
      space: 'toggle-details',
      u: 'bump-up',
      d: 'bump-down',
      p: 'park',
      s: 'snooze',
      m: 'merge',
      enter: 'start',
      o: 'open',
      r: 'refresh',
    });
  });

  it('ignores unbound keys', () => {
    expect(press('x')).toBeNull();
    expect(press('J')).toBeNull();
  });

  it('leaves keys alone while the owner types in a field', () => {
    expect(commandForKey({ key: 'j', metaKey: false, ctrlKey: false, altKey: false, editing: true })).toBeNull();
  });

  it('leaves modified keys to the OS and the app menu', () => {
    expect(press('r', { metaKey: true })).toBeNull();
    expect(press('r', { ctrlKey: true })).toBeNull();
    expect(press('p', { altKey: true })).toBeNull();
  });

  it('names the shortcut in button titles', () => {
    expect(titleWithShortcut('park')).toBe('Park (p)');
    expect(titleWithShortcut('start')).toBe('Start in Claude (↵)');
    expect(titleWithShortcut('merge')).toBe('Merge (m)');
  });
});
