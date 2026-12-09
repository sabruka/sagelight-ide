import { describe, expect, it } from 'vitest';
import { added, edited, fromRows, moved, priorityRows, removed } from './priorities';

const list = { before: ['Sentry alerts', 'PLAT epic'], after: ['Docs'] };

describe('the priority list', () => {
  it('reads as one list with the algorithm in its place, and back', () => {
    expect(priorityRows(list)).toEqual([
      { kind: 'entry', text: 'Sentry alerts' },
      { kind: 'entry', text: 'PLAT epic' },
      { kind: 'algorithm' },
      { kind: 'entry', text: 'Docs' },
    ]);
    expect(fromRows(priorityRows(list))).toEqual(list);
  });

  it('moves an entry past the algorithm, and the algorithm past an entry', () => {
    expect(moved(list, 1, 1)).toEqual({ before: ['Sentry alerts'], after: ['PLAT epic', 'Docs'] });
    expect(moved(list, 2, -1)).toEqual({ before: ['Sentry alerts'], after: ['PLAT epic', 'Docs'] });
    expect(moved(list, 0, 1)).toEqual({ before: ['PLAT epic', 'Sentry alerts'], after: ['Docs'] });
  });

  it('stays put at either end', () => {
    expect(moved(list, 0, -1)).toBe(list);
    expect(moved(list, 3, 1)).toBe(list);
  });

  it('adds before the algorithm, removes and edits entries, and never removes or edits the algorithm', () => {
    expect(added(list, 'Reviews')).toEqual({ before: ['Sentry alerts', 'PLAT epic', 'Reviews'], after: ['Docs'] });
    expect(removed(list, 3)).toEqual({ before: ['Sentry alerts', 'PLAT epic'], after: [] });
    expect(removed(list, 2)).toEqual(list);
    expect(edited(list, 0, 'Datadog alerts')).toEqual({ before: ['Datadog alerts', 'PLAT epic'], after: ['Docs'] });
    expect(edited(list, 2, 'x')).toEqual(list);
  });
});
