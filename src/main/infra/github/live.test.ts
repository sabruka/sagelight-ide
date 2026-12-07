// Live, read-only check of GhSource against the owner's real `gh` login. It never merges: it only runs the one
// GraphQL query. Free, but opt-in:  SAGELIGHT_LIVE=1 npx vitest run src/main/infra/github/live.test.ts
// It prints counts and states, never repo names, titles or logins, straight to stdout.

import { describe, expect, it } from 'vitest';
import { allowedMergeMethods } from '@shared/domain';
import { expectContractItems } from '../../domain/testing/item-source-contract';
import { DEFAULT_SETTINGS } from '../settings/defaults';
import { GhSource } from './gh-source';

const print = (line: string) => process.stdout.write(`[live] ${line}\n`);

describe.skipIf(process.env.SAGELIGHT_LIVE !== '1')('live GitHub fetch', () => {
  it('reads approvals and merge state for every open PR', { timeout: 60_000 }, async () => {
    const { ignoredReviewers } = DEFAULT_SETTINGS;
    const items = await new GhSource({ ignoredReviewers: () => ignoredReviewers }).fetch(new AbortController().signal);
    expectContractItems('github', items);
    const prs = items.filter((item) => item.kind === 'github-pr');

    print(`${items.length} items, ${prs.length} PRs`);
    prs.forEach(({ metadata }, index) => {
      const approvedBy = typeof metadata.approvedBy === 'string' ? metadata.approvedBy.split(',').filter(Boolean) : [];
      expect(metadata.approvals).toBe(approvedBy.length);
      expect(allowedMergeMethods(metadata.mergeMethods).join(',')).toBe(metadata.mergeMethods);
      print(
        `PR ${index + 1}: ${String(metadata.role)}, ${String(metadata.approvals)} approval(s), ` +
          `${String(metadata.ignoredApprovers).split(',').filter(Boolean).length} ignored, review ${String(metadata.reviewDecision)}, ` +
          `merge state ${String(metadata.mergeState)}${metadata.draft ? ' (draft)' : ''}, ` +
          `methods ${String(metadata.mergeMethods) || 'none'}, base branch ${metadata.baseRef ? 'set' : 'missing'}`,
      );
    });
  });
});
