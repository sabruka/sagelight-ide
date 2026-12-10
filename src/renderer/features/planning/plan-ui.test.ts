import { describe, expect, it } from 'vitest';
import type { IsoDate } from '@shared/domain';
import { HoldGesture, parseWords, readLine, shortDate } from './plan-ui';

const now = new Date('2026-12-10T12:00:00');
const iso = (value: string) => new Date(value).toISOString() as IsoDate;

describe('shortDate', () => {
  it('drops the year inside the current one', () => {
    expect(shortDate(iso('2026-12-03T09:00:00'), now)).toBe('Dec 3');
    expect(shortDate(iso('2025-04-20T09:00:00'), now)).toBe('Apr 20, 2025');
  });
});

describe('parseWords', () => {
  it('splits on commas and drops blanks', () => {
    expect(parseWords(' approved, signed off,, final ')).toEqual(['approved', 'signed off', 'final']);
    expect(parseWords('')).toEqual([]);
  });
});

describe('readLine', () => {
  it('says when a source was read, or why it was not', () => {
    expect(readLine({ status: 'unread' }, now)).toBe('Not read yet');
    expect(readLine({ status: 'ok', at: iso('2026-12-09T10:00:00'), value: null }, now)).toBe('Read Dec 9');
    expect(readLine({ status: 'error', at: iso('2026-12-09T10:00:00'), message: 'Jira answered 503' }, now)).toBe(
      "Couldn't read (Dec 9): Jira answered 503",
    );
  });
});

describe('HoldGesture', () => {
  it('is a click when lifted before the hold, without moving', () => {
    const gesture = new HoldGesture();
    gesture.press(10, 10);
    expect(gesture.move(12, 11)).toBe(false);
    expect(gesture.release()).toBe('click');
  });

  it('drags once held, and drops on the lift', () => {
    const gesture = new HoldGesture();
    gesture.press(10, 10);
    expect(gesture.held()).toBe(true);
    expect(gesture.move(200, 40)).toBe(true);
    expect(gesture.release()).toBe('drop');
  });

  it('is neither when the pointer moves before the hold ends', () => {
    const gesture = new HoldGesture();
    gesture.press(10, 10);
    expect(gesture.move(30, 10)).toBe(false);
    expect(gesture.held()).toBe(false);
    expect(gesture.move(60, 10)).toBe(false);
    expect(gesture.release()).toBe('none');
  });
});
