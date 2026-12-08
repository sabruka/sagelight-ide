import { describe, expect, it } from 'vitest';
import type { IntakeEntry } from '@shared/domain';
import { gatherGroups, relatedSets } from './related';
import { testEntry } from './test-entries';

const PROJECTS = new Set(['PLAT']);
const ticket = (key: string) => testEntry('jira', key);
const pr = (id: string, title: string): IntakeEntry => {
  const entry = testEntry('github-pr', id);
  return { ...entry, item: { ...entry.item, title } };
};
const ids = (entries: readonly IntakeEntry[]) => entries.map((entry) => entry.item.externalId);

const t1 = ticket('PLAT-1');
const a = pr('web#1', 'PLAT-1 fix');
const alert = testEntry('alert', 'dd:1');
const b = pr('web#2', 'PLAT-2 fix');
const t2 = ticket('PLAT-2');
const c = pr('api#3', 'PLAT-1 and PLAT-2 together');

describe('relatedSets', () => {
  it('joins every row sharing a key, through a PR that names two keys', () => {
    const sets = relatedSets([t1, a, alert, b, t2, c], PROJECTS);
    expect([...sets.entries()]).toEqual([t1, a, b, t2, c].map((entry) => [entry.item.id, 0]));
  });

  it('numbers separate sets by first appearance', () => {
    const sets = relatedSets([t1, a, alert, b, t2], PROJECTS);
    expect(Object.fromEntries(sets)).toEqual({
      [t1.item.id]: 0,
      [a.item.id]: 0,
      [b.item.id]: 1,
      [t2.item.id]: 1,
    });
  });

  it('leaves a lone ticket out of any set', () => {
    expect(relatedSets([t1, alert], PROJECTS).size).toBe(0);
  });
});

describe('gatherGroups', () => {
  it('moves each set up to sit after its first member, keeping the rest in order', () => {
    const x = ticket('PLAT-7');
    const y = testEntry('alert', 'dd:2');
    const z = testEntry('alert', 'dd:3');
    const list = [a, x, y, t1, z];
    const [rest] = gatherGroups([{ id: 'rest', entries: list }], relatedSets(list, PROJECTS));
    expect(ids(rest!.entries)).toEqual(['web#1', 'PLAT-1', 'PLAT-7', 'dd:2', 'dd:3']);
  });

  it('moves a set into its first member’s group, leaving rows of groups that stay put', () => {
    const lone = testEntry('alert', 'dd:9');
    const groups = [
      { id: 'pinned' as const, entries: [c] },
      { id: 'features' as const, entries: [t1, lone] },
      { id: 'rest' as const, entries: [alert, a] },
    ];
    const sets = relatedSets([c, t1, lone, alert, a], PROJECTS);

    const gathered = gatherGroups(groups, sets, (group) => group.id === 'pinned');

    expect(gathered.map((group) => [group.id, ids(group.entries)])).toEqual([
      ['pinned', ['api#3']],
      ['features', ['PLAT-1', 'web#1', 'dd:9']],
      ['rest', ['dd:1']],
    ]);
  });

  it('drops a group the move empties', () => {
    const groups = [
      { id: 'features' as const, entries: [t1] },
      { id: 'rest' as const, entries: [a] },
    ];
    const gathered = gatherGroups(groups, relatedSets([t1, a], PROJECTS));
    expect(gathered.map((group) => [group.id, ids(group.entries)])).toEqual([['features', ['PLAT-1', 'web#1']]]);
  });
});
