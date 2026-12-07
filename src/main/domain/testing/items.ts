// Invented inbox items for unit tests. Never real tickets or messages.

import { itemId, type InboxItem, type IsoDate, type ItemKind, type SourceId } from '@shared/domain';
import { fingerprint } from '../fingerprint';

const SOURCE: Record<ItemKind, SourceId> = {
  jira: 'jira',
  slack: 'slack',
  'github-pr': 'github',
  'github-issue': 'github',
  alert: 'alerts',
};

export function makeItem(
  kind: ItemKind,
  externalId: string,
  overrides: Partial<Omit<InboxItem, 'id' | 'kind' | 'externalId' | 'fingerprint'>> = {},
): InboxItem {
  const base = {
    sourceId: SOURCE[kind],
    title: `Invented ${kind} ${externalId}`,
    summary: '',
    url: `https://example.test/${kind}/${externalId}`,
    workspaceKey: null,
    metadata: {},
    updatedAt: '2026-12-01T09:00:00.000Z' as IsoDate,
    ...overrides,
  };
  return { ...base, id: itemId(kind, externalId), kind, externalId, fingerprint: fingerprint(base) };
}

export const iso = (value: string): IsoDate => new Date(value).toISOString() as IsoDate;
