// Which writes to a PR the owner may ask for. Checked before GitHub is called, so a refused one never reaches it.

import { allowedMergeMethods, type InboxItem, type MergeMethod } from '@shared/domain';

/** An inbox item known to be a GitHub PR: the only item PullRequestActions accepts. */
export type PullRequest = InboxItem & { readonly kind: 'github-pr' };

const isPullRequest = (item: InboxItem): item is PullRequest => item.kind === 'github-pr';

function pullRequest(item: InboxItem, verb: string): PullRequest {
  if (!isPullRequest(item)) throw new Error(`${item.externalId} is not a pull request, so it cannot be ${verb}.`);
  return item;
}

/** The PR, or an error when it is not one or its repo does not allow `method`. */
export function mergeablePullRequest(item: InboxItem, method: MergeMethod): PullRequest {
  const pr = pullRequest(item, 'merged');
  if (!allowedMergeMethods(pr.metadata.mergeMethods).includes(method)) {
    throw new Error(`${pr.workspaceKey ?? pr.externalId} does not allow --${method}.`);
  }
  return pr;
}

/** The PR, or an error when it is not one or not the owner's: Sagelight closes only the owner's own PRs. */
export function closablePullRequest(item: InboxItem): PullRequest {
  const pr = pullRequest(item, 'closed');
  if (pr.metadata.role !== 'author') {
    throw new Error(`${pr.externalId} is not your PR, so Sagelight will not close it.`);
  }
  return pr;
}
