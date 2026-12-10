import { describe, expect, it } from 'vitest';
import { isShiftEnter, NEW_LINE } from './keys';

const key = (overrides: Partial<KeyboardEvent>) =>
  ({ key: 'Enter', shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...overrides }) as KeyboardEvent;

describe('Shift+Enter in a Workspace terminal', () => {
  it('is Shift+Enter alone, never Enter or Enter with another modifier', () => {
    expect(isShiftEnter(key({ shiftKey: true }))).toBe(true);
    expect(isShiftEnter(key({}))).toBe(false);
    expect(isShiftEnter(key({ shiftKey: true, metaKey: true }))).toBe(false);
    expect(isShiftEnter(key({ shiftKey: true, altKey: true }))).toBe(false);
    expect(isShiftEnter(key({ shiftKey: true, key: 'a' }))).toBe(false);
  });

  it("sends ESC then Enter, Claude Code's new line", () => {
    expect(NEW_LINE).toBe('\u001b\r');
  });
});
