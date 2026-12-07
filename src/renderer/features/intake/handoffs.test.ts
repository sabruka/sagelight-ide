import { describe, expect, it } from 'vitest';
import { ITEM_KINDS } from '@shared/domain';
import { availableHandoffs } from './handoffs';
import { testItem } from './test-entries';

describe('availableHandoffs', () => {
  it('offers only investigate, on every kind', () => {
    for (const kind of ITEM_KINDS) {
      expect(availableHandoffs(testItem(kind, 'X-1', { ci: 'failing' }))).toEqual(['investigate']);
    }
  });
});
