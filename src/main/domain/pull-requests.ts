// Which writes to a PR the owner may ask for. Checked before GitHub is called, so a refused one never reaches it.

import { allowedMergeMethods, type IntakeItem, type MergeMethod } from '@shared/domain';
import type { MarkReadyResult } from '@shared/ipc';
import type { PrAnnouncer, PullRequestActions } from './ports';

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

/** The PR, or an error unless it is the owner's own: Retry post announces only those. */
export function announceablePullRequest(item: IntakeItem): PullRequest {
  const pr = pullRequest(item, 'announced');
  if (pr.metadata.role !== 'author') throw new Error(`${pr.externalId} is not your PR, so Sagelight will not post it.`);
  return pr;
}

/** Backslashes and brackets, escaped so a title cannot end its markdown link early. */
const escapeLinkText = (text: string): string => text.replace(/[\\[\]]/g, (char) => `\\${char}`);

/**
 * The Slack post for a ready PR: its title as a link to it. The Slack connector's send tool takes standard markdown,
 * so the link is `[title](url)`, not Slack's own `<url|title>`.
 */
export const prAnnouncement = (pr: PullRequest): string => `[${escapeLinkText(pr.title)}](${pr.url})`;

/** A Slack channel name (lowercase, as Slack stores it) or a channel id. */
export const CHANNEL = /^(#?[a-z0-9][a-z0-9._-]{0,79}|[CG][A-Z0-9]{6,})$/;

/** A channel as typed: trimmed, a leading `#` dropped. */
export const normalizeChannel = (value: string): string => value.trim().replace(/^#/, '');

export interface MarkReadyDeps {
  actions: PullRequestActions;
  announcer: PrAnnouncer;
  /** The Primary PR request channel; '' posts nothing. */
  channel: string;
}

/** Marks the PR ready, then posts it to the channel. A failed post is reported, not thrown: the PR is ready either way. */
export async function markReadyAndAnnounce(
  { actions, announcer, channel }: MarkReadyDeps,
  pr: PullRequest,
  signal: AbortSignal,
): Promise<MarkReadyResult> {
  await actions.markReady(pr, signal);
  if (channel === '') return { posted: 'none' };
  try {
    await announcer.announce({ channel, text: prAnnouncement(pr) }, signal);
    return { posted: 'yes', channel };
  } catch (error) {
    return { posted: 'failed', channel, message: error instanceof Error ? error.message : String(error) };
  }
}
