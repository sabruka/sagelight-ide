// Builders for unit tests: a valid entry with only the fields a test cares about overridden.

import {
  itemId,
  type InboxEntry,
  type InboxItem,
  type InboxSnapshot,
  type IsoDate,
  type ItemKind,
  type ItemVisibility,
  type Ranking,
} from '@shared/domain';

const SOURCE_OF: Record<ItemKind, InboxItem['sourceId']> = {
  jira: 'jira',
  slack: 'slack',
  'github-pr': 'github',
  'github-issue': 'github',
  alert: 'alerts',
};

export function testItem(kind: ItemKind, externalId: string, metadata: InboxItem['metadata'] = {}): InboxItem {
  return {
    id: itemId(kind, externalId),
    kind,
    sourceId: SOURCE_OF[kind],
    externalId,
    title: `${kind} ${externalId}`,
    summary: '',
    url: `https://example.test/${externalId}`,
    workspaceKey: null,
    metadata,
    updatedAt: '2026-12-01T10:00:00.000Z' as IsoDate,
    fingerprint: externalId,
  };
}

export function testEntry(
  kind: ItemKind,
  externalId: string,
  overrides: { metadata?: InboxItem['metadata']; ranking?: Partial<Ranking>; visibility?: ItemVisibility } = {},
): InboxEntry {
  return {
    item: testItem(kind, externalId, overrides.metadata),
    ranking: { rank: 1, score: 50, horizon: 'short', rationale: '', ...overrides.ranking },
    visibility: overrides.visibility ?? { state: 'active' },
    feedback: [],
    changedSincePark: false,
  };
}

export const testSnapshot = (entries: InboxEntry[]): InboxSnapshot => ({
  entries,
  sources: { jira: { state: 'idle' }, slack: { state: 'idle' }, github: { state: 'idle' }, alerts: { state: 'idle' } },
  refreshing: false,
  lastRefreshedAt: null,
  rankedBy: null,
  rankingNotice: null,
});
