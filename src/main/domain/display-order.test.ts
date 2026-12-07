import { describe, expect, it } from 'vitest';
import type { ItemId } from '@shared/domain';
import { bump, placeByScore, type Ranked } from './display-order';
import { makeItem } from './testing/items';

const row = (name: string, score = 50): Ranked => ({
  item: makeItem('jira', name),
  assessment: { score, horizon: 'short', rationale: name },
});
const ids = (list: readonly Ranked[]) => list.map((r) => r.item.externalId);
const id = (name: string) => makeItem('jira', name).id;
const allActive = () => true;

describe('bump', () => {
  const list = ['A', 'B', 'C', 'D'].map((name) => row(name));

  it('moves an item up one place', () => {
    expect(ids(bump(list, id('C'), 'up', false, allActive))).toEqual(['A', 'C', 'B', 'D']);
  });

  it('moves an item down one place', () => {
    expect(ids(bump(list, id('B'), 'down', false, allActive))).toEqual(['A', 'C', 'B', 'D']);
  });

  it('moves an item to the top or the bottom', () => {
    expect(ids(bump(list, id('C'), 'up', true, allActive))).toEqual(['C', 'A', 'B', 'D']);
    expect(ids(bump(list, id('B'), 'down', true, allActive))).toEqual(['A', 'C', 'D', 'B']);
  });

  it('leaves the order alone at the edge', () => {
    expect(bump(list, id('A'), 'up', false, allActive)).toBe(list);
    expect(bump(list, id('D'), 'down', true, allActive)).toBe(list);
  });

  it('steps over hidden items, which keep their slots', () => {
    const hidden = new Set<ItemId>([id('B')]);
    const isActive = (itemId: ItemId) => !hidden.has(itemId);

    expect(ids(bump(list, id('C'), 'up', false, isActive))).toEqual(['C', 'B', 'A', 'D']);
    expect(ids(bump(list, id('D'), 'up', true, isActive))).toEqual(['D', 'B', 'A', 'C']);
  });
});

describe('placeByScore', () => {
  const list = [row('A', 90), row('B', 60), row('C', 30)];

  it('inserts before the first lower-scored item', () => {
    expect(ids(placeByScore(list, row('N', 70)))).toEqual(['A', 'N', 'B', 'C']);
  });

  it('places after items with an equal score, and last when nothing scores lower', () => {
    expect(ids(placeByScore(list, row('N', 60)))).toEqual(['A', 'B', 'N', 'C']);
    expect(ids(placeByScore(list, row('N', 10)))).toEqual(['A', 'B', 'C', 'N']);
  });

  it('moves an item that is already listed instead of duplicating it', () => {
    expect(ids(placeByScore(list, row('C', 95)))).toEqual(['C', 'A', 'B']);
  });
});
