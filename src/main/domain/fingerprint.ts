import { createHash } from 'node:crypto';
import type { IntakeItem } from '@shared/domain';

/** Metadata that means "something happened at the source" even when `updatedAt` stays put (CI finishing, a thread reply). */
const CHANGE_KEYS = ['status', 'ci', 'reviewDecision', 'replyCount'] as const;

export function fingerprint(item: Pick<IntakeItem, 'updatedAt' | 'metadata'>): string {
  const facts = [item.updatedAt, ...CHANGE_KEYS.map((key) => item.metadata[key] ?? null)];
  return createHash('sha256').update(JSON.stringify(facts)).digest('hex').slice(0, 16);
}
