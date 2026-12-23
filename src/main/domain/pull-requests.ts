// Which writes to a PR the owner may ask for. Checked before GitHub is called, so a refused one never reaches it.

import { allowedMergeMethods, type IntakeItem, type MergeMethod } from '@shared/domain';
import type { ClipboardContent } from './ports';

/** An Intake item known to be a GitHub PR: the only item PullRequestActions accepts. */
export type PullRequest = IntakeItem & { readonly kind: 'github-pr' };

const isPullRequest = (item: IntakeItem): item is PullRequest => item.kind === 'github-pr';

function pullRequest(item: IntakeItem, verb: string): PullRequest {
  if (!isPullRequest(item)) throw new Error(`${item.externalId} is not a pull request, so it cannot be ${verb}.`);
  return item;
}

/** The PR, or an error when it is not one or its repo does not allow `method`. */
export function mergeablePullRequest(item: IntakeItem, method: MergeMethod): PullRequest {
  const pr = pullRequest(item, 'merged');
  if (!allowedMergeMethods(pr.metadata.mergeMethods).includes(method)) {
    throw new Error(`${pr.workspaceKey ?? pr.externalId} does not allow --${method}.`);
  }
  return pr;
}

/** The PR, or an error when it is not one or not the owner's: Sagelight closes only the owner's own PRs. */
export function closablePullRequest(item: IntakeItem): PullRequest {
  const pr = pullRequest(item, 'closed');
  if (pr.metadata.role !== 'author') {
    throw new Error(`${pr.externalId} is not your PR, so Sagelight will not close it.`);
  }
  return pr;
}

/** The PR, or an error unless it is the owner's own draft: Sagelight marks only those ready. */
export function readyablePullRequest(item: IntakeItem): PullRequest {
  const pr = pullRequest(item, 'marked ready');
  if (pr.metadata.role !== 'author' || pr.metadata.draft !== true) {
    throw new Error(`${pr.externalId} is not your draft, so Sagelight will not mark it ready.`);
  }
  return pr;
}

/** The PR, or an error for anything else: Copy Review Request Message copies any PR, the owner's or not. */
export function reviewablePullRequest(item: IntakeItem): PullRequest {
  return pullRequest(item, 'shared for review');
}

/** Text made safe to put in HTML, for the rich half of a clipboard copy. */
export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? char);

/**
 * The review request the owner pastes in Slack: the PR title linked to the PR. Slack pastes the HTML as a link; apps
 * that take plain text get the title and the URL.
 */
export const reviewRequestMessage = (pr: PullRequest): ClipboardContent => ({
  html: `<a href="${escapeHtml(pr.url)}">${escapeHtml(pr.title)}</a>`,
  text: `${pr.title} ${pr.url}`,
});

/** A Slack channel name (lowercase, as Slack stores it) or a channel id. */
export const CHANNEL = /^(#?[a-z0-9][a-z0-9._-]{0,79}|[CG][A-Z0-9]{6,})$/;

/** A channel as typed: trimmed, a leading `#` dropped. */
export const normalizeChannel = (value: string): string => value.trim().replace(/^#/, '');
