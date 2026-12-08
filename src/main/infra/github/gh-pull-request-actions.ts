import type { MergeMethod } from '@shared/domain';
import type { PullRequestActions } from '../../domain/ports';
import type { PullRequest } from '../../domain/pull-requests';
import { execFileText, type Exec } from './exec';

/**
 * Merges, closes and marks ready with `gh pr` (never a shell). A failure rejects with gh's stderr, which Intake shows on the row.
 * No --admin, --auto or --delete-branch, and --comment only when the owner wrote one: branch protection and the repo's own settings decide the rest.
 */
export class GhPullRequestActions implements PullRequestActions {
  constructor(private readonly exec: Exec = execFileText) {}

  async merge(pr: PullRequest, method: MergeMethod, signal: AbortSignal): Promise<void> {
    await this.exec('gh', ['pr', 'merge', pr.url, `--${method}`], { signal });
  }

  async close(pr: PullRequest, signal: AbortSignal, comment?: string): Promise<void> {
    await this.exec('gh', ['pr', 'close', pr.url, ...(comment === undefined ? [] : ['--comment', comment])], {
      signal,
    });
  }

  async markReady(pr: PullRequest, signal: AbortSignal): Promise<void> {
    await this.exec('gh', ['pr', 'ready', pr.url], { signal });
  }
}
