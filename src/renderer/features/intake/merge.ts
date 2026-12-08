// Merging or closing a PR from Intake: which methods a row offers, or why it should not merge yet. Reads the PR
// metadata keys `role`, `draft`, `approvedBy`, `ignoredApprovers`, `unanswered`, `unansweredFrom`, `mergeState`,
// `mergeMethods` and `baseRef`.

import { allowedMergeMethods, approvers, type IntakeItem, type MergeMethod, type MetadataValue } from '@shared/domain';
import { readUnanswered } from './metadata';

export type MergeAvailability = { methods: MergeMethod[] } | { blocked: string };

const UNKNOWN = 'State unknown, refresh';

export const MERGE_METHOD_PRESENTATION: Record<MergeMethod, { label: string; verb: string; hint: string }> = {
  squash: { label: 'Squash and merge', verb: 'Squash and merge', hint: 'Combines every commit into one' },
  merge: { label: 'Create a merge commit', verb: 'Merge', hint: 'Keeps every commit and adds a merge commit' },
  rebase: { label: 'Rebase and merge', verb: 'Rebase and merge', hint: 'Replays each commit onto the base branch' },
};

export const offersMerge = (item: IntakeItem): boolean => item.kind === 'github-pr';

/** Only the owner's own PRs can be closed from Intake. */
export const offersClose = (item: IntakeItem): boolean => offersMerge(item) && item.metadata.role === 'author';

const baseOf = (item: IntakeItem): string =>
  typeof item.metadata.baseRef === 'string' && item.metadata.baseRef !== '' ? item.metadata.baseRef : 'its base';

/** Why GitHub would refuse a merge in this state, or null when it would merge. Unstable means optional checks fail. */
function blockedReason(state: MetadataValue | undefined, base: string): string | null {
  switch (state) {
    case 'clean':
    case 'unstable':
    case 'has_hooks':
      return null;
    case 'blocked':
      return 'Blocked: needs approval or required checks';
    case 'behind':
      return `Behind ${base}`;
    case 'dirty':
      return 'Has conflicts';
    case 'draft':
      return 'Draft';
    default:
      return UNKNOWN;
  }
}

/**
 * GitHub counts every approval, so it calls a PR clean that only ignored reviewers (`settings.ignoredReviewers`)
 * approved. The owner wants a person's approval first.
 */
function needsRealApproval(metadata: IntakeItem['metadata']): string | null {
  const ignored = approvers(metadata.ignoredApprovers);
  if (ignored.length === 0 || approvers(metadata.approvedBy).length > 0) return null;
  return `Needs an approval from someone other than ${ignored.join(', ')}`;
}

/** "2 unanswered comments from wongbsn, emmafattori14": comments still waiting on the author. */
export function unansweredComments(metadata: IntakeItem['metadata']): string | null {
  const { count, from } = readUnanswered(metadata);
  if (count === 0) return null;
  const what = `${count} unanswered ${count === 1 ? 'comment' : 'comments'}`;
  return from.length > 0 ? `${what} from ${from.join(', ')}` : what;
}

export function mergeAvailability(item: IntakeItem): MergeAvailability {
  if (!offersMerge(item)) return { blocked: 'Not a pull request' };
  // GitHub reports a draft as behind, dirty or unknown, so the draft flag decides first.
  const blocked =
    item.metadata.draft === true
      ? 'Draft'
      : (needsRealApproval(item.metadata) ?? blockedReason(item.metadata.mergeState, baseOf(item)));
  if (blocked) return { blocked };
  const methods = allowedMergeMethods(item.metadata.mergeMethods);
  return methods.length > 0 ? { methods } : { blocked: UNKNOWN };
}

/** "Squash and merge acme/web#88 into main?", after any unanswered comments: they never block it, only show. */
export function mergeQuestion(item: IntakeItem, method: MergeMethod): string {
  const question = `${MERGE_METHOD_PRESENTATION[method].verb} ${item.externalId} into ${baseOf(item)}?`;
  const waiting = unansweredComments(item.metadata);
  return waiting ? `${waiting}. ${question}` : question;
}

/** What the Merge menu leads to: merging with one of the repo's methods, or closing without merging. */
/** `comment`: what the owner closes the PR with, posted on it; absent for a plain close. */
export type PullRequestAction = { type: 'merge'; method: MergeMethod } | { type: 'close'; comment?: string };

/** The question the inline confirm asks: "Squash and merge acme/web#88 into main?", "Close acme/web#88 without merging?" */
export const confirmQuestion = (item: IntakeItem, action: PullRequestAction): string =>
  action.type === 'merge' ? mergeQuestion(item, action.method) : `Close ${item.externalId} without merging?`;

/** "Mark acme/web#88 ready for review and copy a review request message?" */
export const markReadyQuestion = (pr: IntakeItem): string =>
  `Mark ${pr.externalId} ready for review and copy a review request message?`;
