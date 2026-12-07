// The ItemSource contract (Liskov): every source's items must satisfy this, whatever the source.

import { expect } from 'vitest';
import { itemId, type IntakeItem, type SourceId } from '@shared/domain';
import { fingerprint } from '../fingerprint';
import { intakeItemSchema } from '../schemas';

export function expectContractItems(sourceId: SourceId, items: readonly IntakeItem[]): void {
  for (const item of items) {
    expect(intakeItemSchema.parse(item)).toEqual(item);
    expect(item.sourceId).toBe(sourceId);
    expect(item.id).toBe(itemId(item.kind, item.externalId));
    expect(item.fingerprint).toBe(fingerprint(item));
    expect(item.url).toMatch(/^https:\/\//);
    expect(new Date(item.updatedAt).toISOString()).toBe(item.updatedAt);
  }
  expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
}
