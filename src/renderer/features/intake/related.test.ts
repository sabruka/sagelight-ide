import { describe, expect, it } from 'vitest';
import type { IntakeEntry } from '@shared/domain';
import { gatherSets, relatedSets } from './related';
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

describe('gatherSets', () => {
  it('moves each set up to sit after its first member, keeping the rest in order', () => {
    const x = ticket('PLAT-7');
    const y = testEntry('alert', 'dd:2');
    const z = testEntry('alert', 'dd:3');
    const list = [a, x, y, t1, z];
    expect(ids(gatherSets(list, relatedSets(list, PROJECTS)))).toEqual(['web#1', 'PLAT-1', 'PLAT-7', 'dd:2', 'dd:3']);
  });
});
