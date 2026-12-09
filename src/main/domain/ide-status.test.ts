import { describe, expect, it } from 'vitest';
import type { IntakeSnapshot } from '@shared/domain';
import { DEFAULT_STATUS_TRANSLATIONS } from '@shared/statuses';
import { withIdeStatuses } from './ide-status';
import { makeItem } from './testing/items';

describe('withIdeStatuses', () => {
  it("tags each Jira ticket with what its status means under the owner's translations, and leaves the rest", () => {
    const doing = makeItem('jira', 'PLAT-1', { metadata: { status: 'Doing' } });
    const odd = makeItem('jira', 'PLAT-2', { metadata: { status: 'Blocked' } });
    const pr = makeItem('github-pr', 'acme/web#1', { metadata: { status: 'Doing' } });
    const snapshot = { entries: [doing, odd, pr].map((item) => ({ item })) } as unknown as IntakeSnapshot;

    const joined = withIdeStatuses(snapshot, { ...DEFAULT_STATUS_TRANSLATIONS, 'in-progress': ['Doing'] });

    expect(joined.entries.map((entry) => entry.item.metadata.ideStatus)).toEqual(['in-progress', null, undefined]);
    expect(joined.entries[0]?.item.metadata.status).toBe('Doing');
  });
});
