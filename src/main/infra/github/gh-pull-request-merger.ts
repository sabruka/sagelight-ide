import { allowedMergeMethods, type InboxItem, type MergeMethod } from '@shared/domain';
import type { PullRequestMerger } from '../../domain/ports';
import { execFileText, type Exec } from './exec';

/** The `gh pr merge` argv for `item`, or an error when GitHub must not be asked at all. */
function mergeArgs(item: InboxItem, method: MergeMethod): string[] {
  if (item.kind !== 'github-pr') throw new Error(`${item.externalId} is not a pull request, so it cannot be merged.`);
  if (!allowedMergeMethods(item.metadata.mergeMethods).includes(method)) {
    throw new Error(`${item.workspaceKey ?? item.externalId} does not allow --${method}.`);
  }
  // No --admin, --auto or --delete-branch: branch protection and the repo's own auto-delete setting decide.
  return ['pr', 'merge', item.url, `--${method}`];
}

/** Merges with `gh pr merge` (never a shell). A failure rejects with gh's stderr, which the inbox shows on the row. */
export class GhPullRequestMerger implements PullRequestMerger {
  constructor(private readonly exec: Exec = execFileText) {}

  async merge(item: InboxItem, method: MergeMethod, signal: AbortSignal): Promise<void> {
    await this.exec('gh', mergeArgs(item, method), { signal });
  }
}
