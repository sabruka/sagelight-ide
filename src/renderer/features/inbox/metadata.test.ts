import { describe, expect, it } from 'vitest';
import { isReadyToPickUp, metadataHighlights } from './metadata';

const now = new Date(2026, 11, 7, 14, 30);
const expectedDay = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(
  new Date(2026, 11, 20),
);
const texts = (metadata: Parameters<typeof metadataHighlights>[0]) =>
  metadataHighlights(metadata, now).map(({ text, tone }) => `${text}:${tone}`);

describe('metadataHighlights', () => {
  it('shows status, priority, due, CI and channel in that order', () => {
    expect(
      texts({ channel: '#eng', ci: 'failing', due: '2026-12-20', priority: 'High', status: 'In Progress', extra: 'x' }),
    ).toEqual(['In Progress:neutral', 'High:neutral', `due ${expectedDay}:neutral`, 'CI failing:bad', '#eng:neutral']);
  });

  it('flags due dates by calendar day in local time', () => {
    expect(texts({ due: '2026-12-05' })).toEqual(['overdue 2d:bad']);
    expect(texts({ due: '2026-12-07' })).toEqual(['due today:bad']);
    expect(texts({ due: '2026-12-08' })).toEqual(['due tomorrow:warn']);
    expect(texts({ due: 'next sprint' })).toEqual(['due next sprint:neutral']);
  });

  it('skips empty and non-text values', () => {
    expect(texts({ status: '  ', priority: null, channel: false })).toEqual([]);
  });
});

describe('isReadyToPickUp', () => {
  it('is true only for unassigned items', () => {
    expect(isReadyToPickUp({ assignment: 'unassigned' })).toBe(true);
    expect(isReadyToPickUp({ assignment: 'me' })).toBe(false);
    expect(isReadyToPickUp({})).toBe(false);
  });
});
