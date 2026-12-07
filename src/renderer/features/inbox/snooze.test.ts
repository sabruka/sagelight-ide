import { describe, expect, it } from 'vitest';
import { SNOOZE_PRESETS, snoozeUntilDate } from './snooze';

const preset = (id: (typeof SNOOZE_PRESETS)[number]['id']) => {
  const found = SNOOZE_PRESETS.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no preset ${id}`);
  return found;
};

/** Local wall-clock fields, so the assertions hold in every time zone. */
const local = (date: Date) => [
  date.getFullYear(),
  date.getMonth() + 1,
  date.getDate(),
  date.getHours(),
  date.getMinutes(),
];

// 2026-12-07 is a Monday.
const mondayAfternoon = new Date(2026, 11, 7, 14, 30);

describe('snooze presets', () => {
  it('later today is three hours from now', () => {
    expect(local(preset('later-today').until(mondayAfternoon))).toEqual([2026, 12, 7, 17, 30]);
  });

  it('later today late at night rolls into the next day', () => {
    expect(local(preset('later-today').until(new Date(2026, 11, 7, 23, 15)))).toEqual([2026, 12, 8, 2, 15]);
  });

  it('tomorrow is 9am the next day, across a month end', () => {
    expect(local(preset('tomorrow').until(mondayAfternoon))).toEqual([2026, 12, 8, 9, 0]);
    expect(local(preset('tomorrow').until(new Date(2026, 11, 31, 22, 0)))).toEqual([2027, 1, 1, 9, 0]);
  });

  it('next Monday is 9am on the following Monday from every weekday', () => {
    const expected = [
      [new Date(2026, 11, 7, 8, 0), [2026, 12, 14, 9, 0]], // Monday before 9am still skips a week
      [mondayAfternoon, [2026, 12, 14, 9, 0]],
      [new Date(2026, 11, 9, 12, 0), [2026, 12, 14, 9, 0]], // Wednesday
      [new Date(2026, 11, 12, 12, 0), [2026, 12, 14, 9, 0]], // Saturday
      [new Date(2026, 11, 13, 23, 59), [2026, 12, 14, 9, 0]], // Sunday night
      [new Date(2026, 11, 29, 12, 0), [2027, 1, 4, 9, 0]], // Tuesday, across a year end
    ] as const;
    for (const [now, want] of expected) expect(local(preset('next-monday').until(now))).toEqual(want);
  });
});

describe('snoozeUntilDate', () => {
  it('resolves a picked day to 9am local', () => {
    const until = snoozeUntilDate('2026-12-20', mondayAfternoon);
    expect(until && local(until)).toEqual([2026, 12, 20, 9, 0]);
  });

  it('accepts tomorrow but rejects today once 9am has passed, and any past day', () => {
    expect(snoozeUntilDate('2026-12-08', mondayAfternoon)).not.toBeNull();
    expect(snoozeUntilDate('2026-12-07', mondayAfternoon)).toBeNull();
    expect(snoozeUntilDate('2026-12-01', mondayAfternoon)).toBeNull();
  });

  it('rejects input that is not a calendar day', () => {
    for (const value of ['', 'soon', '2026-12-20T10:00:00Z', '2026-13-45']) {
      expect(snoozeUntilDate(value, mondayAfternoon)).toBeNull();
    }
  });
});
