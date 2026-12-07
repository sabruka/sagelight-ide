import { describe, expect, it } from 'vitest';
import type { IsoDate } from '@shared/domain';
import { fingerprint } from './fingerprint';

const base = { updatedAt: '2026-12-01T09:00:00.000Z' as IsoDate, metadata: { status: 'In Progress', channel: '#eng' } };

describe('fingerprint', () => {
  it('is stable for the same source facts', () => {
    expect(fingerprint(base)).toBe(fingerprint({ ...base, metadata: { ...base.metadata } }));
  });

  it('changes when the item is updated at its source', () => {
    expect(fingerprint({ ...base, updatedAt: '2026-12-02T09:00:00.000Z' as IsoDate })).not.toBe(fingerprint(base));
  });

  it.each([
    ['status', 'Done'],
    ['ci', 'failing'],
    ['reviewDecision', 'approved'],
    ['replyCount', 3],
  ])('changes when %s changes', (key, value) => {
    expect(fingerprint({ ...base, metadata: { ...base.metadata, [key]: value } })).not.toBe(fingerprint(base));
  });

  it('ignores facts that do not mean the item changed', () => {
    expect(fingerprint({ ...base, metadata: { ...base.metadata, channel: '#renamed' } })).toBe(fingerprint(base));
  });
});
