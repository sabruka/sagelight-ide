import { describe, expect, it } from 'vitest';
import type { IntakeEntry } from '@shared/domain';
import { gatherGroups, nestingOf, relatedSets, setEdge } from './related';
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

describe('nestingOf', () => {
  it('nests a PR under the one ticket in the list its key names', () => {
    expect(nestingOf([a, alert, t1], PROJECTS)).toEqual(new Map([[a.item.id, { parent: t1.item.id }]]));
  });

  it('leaves a PR whose ticket is not in the list, or that names no key, unnested', () => {
    expect(nestingOf([a, b, alert], PROJECTS).size).toBe(0);
  });

  it('marks a PR naming two tickets in the list as unable to nest, naming both', () => {
    expect(nestingOf([t1, c, t2], PROJECTS)).toEqual(new Map([[c.item.id, { tickets: ['PLAT-1', 'PLAT-2'] }]]));
  });

  it('nests a PR naming two keys under the only one of them in the list', () => {
    expect(nestingOf([c, t2], PROJECTS)).toEqual(new Map([[c.item.id, { parent: t2.item.id }]]));
  });
});

describe('gatherGroups', () => {
  it('puts the ticket first and its PRs right under it, at the place of the set’s best-ranked row', () => {
    const lone = testEntry('alert', 'dd:9');
    const a2 = pr('web#5', 'PLAT-1 follow-up');
    const list = [a, lone, t1, a2];
    const [rest] = gatherGroups(
      [{ id: 'rest', entries: list }],
      relatedSets(list, PROJECTS),
      nestingOf(list, PROJECTS),
    );
    expect(ids(rest!.entries)).toEqual(['PLAT-1', 'web#1', 'web#5', 'dd:9']);
  });

  it('keeps a PR that cannot nest flat in its set, each ticket still followed by its own PRs', () => {
    const list = [c, b, t1, t2, a];
    const [rest] = gatherGroups(
      [{ id: 'rest', entries: list }],
      relatedSets(list, PROJECTS),
      nestingOf(list, PROJECTS),
    );
    expect(ids(rest!.entries)).toEqual(['api#3', 'PLAT-1', 'web#1', 'PLAT-2', 'web#2']);
  });

  it('moves each set up to sit after its first member, keeping the rest in order', () => {
    const x = ticket('PLAT-7');
    const y = testEntry('alert', 'dd:2');
    const z = testEntry('alert', 'dd:3');
    const list = [a, x, y, t1, z];
    const [rest] = gatherGroups([{ id: 'rest', entries: list }], relatedSets(list, PROJECTS));
    expect(ids(rest!.entries)).toEqual(['web#1', 'PLAT-1', 'PLAT-7', 'dd:2', 'dd:3']);
  });

  it('pulls a whole set into Pinned when one member is pinned, under that member', () => {
    const lone = testEntry('alert', 'dd:9');
    const groups = [
      { id: 'pinned' as const, entries: [c] },
      { id: 'features' as const, entries: [t1, lone] },
      { id: 'rest' as const, entries: [alert, a] },
    ];
    const sets = relatedSets([c, t1, lone, alert, a], PROJECTS);

    const gathered = gatherGroups(groups, sets);

    expect(gathered.map((group) => [group.id, ids(group.entries)])).toEqual([
      ['pinned', ['api#3', 'PLAT-1', 'web#1']],
      ['features', ['dd:9']],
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

describe('setEdge', () => {
  const sets = new Map([
    [t1.item.id, 0],
    [a.item.id, 0],
    [t2.item.id, 1],
  ]);
  const lone = ticket('PLAT-7');

  it('outlines a run of set members once: top on the first, bottom on the last, sides between', () => {
    const rows = [t1, a, ticket('PLAT-1b')];
    const runs = [t1, a, lone, t2];
    expect(runs.map((_, index) => setEdge(runs, index, sets))).toEqual(['first', 'last', null, 'only']);
    const three = new Map([...sets, [rows[2]!.item.id, 0]]);
    expect(rows.map((_, index) => setEdge(rows, index, three))).toEqual(['first', 'middle', 'last']);
  });
});
