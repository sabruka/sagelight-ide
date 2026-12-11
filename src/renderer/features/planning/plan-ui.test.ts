import { describe, expect, it } from 'vitest';
import type { IsoDate } from '@shared/domain';
import { HoldGesture, keepMeasured, parseWords, readLine, shortDate, visibleInterval } from './plan-ui';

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

describe('visibleInterval', () => {
  /** A document whose visibility a test flips, and timers it runs by hand. */
  function fakePage(hidden: boolean) {
    const listeners: (() => void)[] = [];
    const timers = new Map<number, () => void>();
    let nextTimer = 0;
    const page = {
      hidden,
      addEventListener: (_type: 'visibilitychange', listener: () => void) => listeners.push(listener),
      removeEventListener: (_type: 'visibilitychange', listener: () => void) =>
        listeners.splice(listeners.indexOf(listener), 1),
    };
    const clock = {
      setInterval: (fn: () => void) => (timers.set(++nextTimer, fn), nextTimer),
      clearInterval: (timer: number) => timers.delete(timer),
    };
    const flip = (to: boolean) => {
      page.hidden = to;
      listeners.forEach((listener) => listener());
    };
    const tick = () => [...timers.values()].forEach((fn) => fn());
    return { page, clock, flip, tick, timers, listeners };
  }

  it('runs on its interval only while the page is shown, and once on coming back', () => {
    const fake = fakePage(false);
    const runs: string[] = [];
    const stop = visibleInterval(
      () => runs.push('tick'),
      () => runs.push('back'),
      1000,
      fake.page,
      fake.clock,
    );

    fake.tick();
    expect(runs).toEqual(['tick']);
    fake.flip(true);
    expect(fake.timers.size).toBe(0);
    fake.tick();
    expect(runs).toEqual(['tick']);
    fake.flip(false);
    expect(runs).toEqual(['tick', 'back']);
    fake.tick();
    expect(runs).toEqual(['tick', 'back', 'tick']);

    stop();
    expect(fake.timers.size).toBe(0);
    expect(fake.listeners).toHaveLength(0);
  });

  it('starts paused on a hidden page', () => {
    const fake = fakePage(true);
    visibleInterval(
      () => undefined,
      () => undefined,
      1000,
      fake.page,
      fake.clock,
    );
    expect(fake.timers.size).toBe(0);
  });
});

describe('keepMeasured', () => {
  it('carries each node size React Flow measured onto the fresh node with its id, and nothing onto new nodes', () => {
    const current = [
      { id: 'prd', measured: { width: 180, height: 64 } },
      { id: 'qa', measured: { width: 180, height: 72 } },
    ];
    const next = [{ id: 'prd' }, { id: 'release' }, { id: 'qa', measured: { width: 200, height: 80 } }];
    expect(keepMeasured(next, current)).toEqual([
      { id: 'prd', measured: { width: 180, height: 64 } },
      { id: 'release' },
      { id: 'qa', measured: { width: 200, height: 80 } },
    ]);
  });
});
