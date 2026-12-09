import type { IntakeSnapshot } from '@shared/domain';
import { matchStatus, type StatusTranslations } from '@shared/statuses';

/**
 * Each Jira ticket's `metadata.ideStatus`: what its status means to Sagelight under the owner's translations, or null.
 * Joined as the snapshot goes out, so a change in Settings applies at once and never changes a fingerprint.
 */
export function withIdeStatuses(snapshot: IntakeSnapshot, translations: StatusTranslations): IntakeSnapshot {
  return {
    ...snapshot,
    entries: snapshot.entries.map((entry) => {
      const { item } = entry;
      if (item.kind !== 'jira') return entry;
      const status = typeof item.metadata.status === 'string' ? item.metadata.status : '';
      return {
        ...entry,
        item: { ...item, metadata: { ...item.metadata, ideStatus: matchStatus(status, translations) } },
      };
    }),
  };
}
