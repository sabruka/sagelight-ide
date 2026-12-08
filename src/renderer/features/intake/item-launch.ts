// A row's primary action: Merge PR, Resume, QA or Start. Main checks the same launch rules (launch-service.ts)
// before it plans anything, and GitHub's own checks before it merges.

import type { IntakeItem, LaunchPurpose, MergeMethod, OpenSessions, TerminalApp } from '@shared/domain';
import type { IconName } from '../../ui/Icon';
import { mergeAvailability } from './merge';

/** Start runs the owner's pick-up skill on a Jira ticket, or Claude's own prompt on a Slack message. */
export const offersStart = (item: Pick<IntakeItem, 'kind'>): boolean => item.kind === 'jira' || item.kind === 'slack';

export const TERMINAL_APP_LABEL: Record<TerminalApp, string> = { iterm: 'iTerm', herdr: 'Herdr' };

/** Whether a Jira ticket's status reads `status`, ignoring case and spacing. */
function hasStatus(item: IntakeItem, status: string): boolean {
  const value = item.metadata.status;
  return item.kind === 'jira' && typeof value === 'string' && value.trim().toLowerCase() === status;
}

/** What Claude would open for: QA on a ticket In QA, else Start. Null where Claude opens for nothing. */
export function launchPurpose(item: IntakeItem): LaunchPurpose | null {
  if (!offersStart(item)) return null;
  return hasStatus(item, 'in qa') ? 'qa' : 'pick-up';
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The PRs in Intake whose title or branch names the ticket's key: `PLAT-482 Fix login`, `plat-482-fix-login`. */
export function linkedPullRequests(ticket: IntakeItem, items: readonly IntakeItem[]): IntakeItem[] {
  if (ticket.kind !== 'jira') return [];
  const key = new RegExp(`(^|[^A-Za-z0-9])${escapeRegExp(ticket.externalId)}(?![0-9])`, 'i');
  return items.filter((item) => {
    if (item.kind !== 'github-pr') return false;
    const branch = typeof item.metadata.branch === 'string' ? item.metadata.branch : '';
    return key.test(item.title) || key.test(branch);
  });
}

const humanApprovals = (pr: IntakeItem): number =>
  typeof pr.metadata.approvals === 'number' ? pr.metadata.approvals : 0;

/**
 * The PR a ticket In Review can merge now: linked, approved by a person (ignored reviewers don't count), and one
 * GitHub would merge. Its first allowed method, in MERGE_METHODS order.
 */
export function mergeablePullRequest(
  ticket: IntakeItem,
  items: readonly IntakeItem[],
): { pr: IntakeItem; method: MergeMethod } | null {
  if (!hasStatus(ticket, 'in review')) return null;
  for (const pr of linkedPullRequests(ticket, items)) {
    const availability = mergeAvailability(pr);
    if (humanApprovals(pr) > 0 && 'methods' in availability && availability.methods[0]) {
      return { pr, method: availability.methods[0] };
    }
  }
  return null;
}

export type PrimaryAction =
  | { kind: 'merge'; pr: IntakeItem; method: MergeMethod }
  | { kind: 'resume'; purpose: LaunchPurpose }
  | { kind: 'launch'; purpose: LaunchPurpose };

/**
 * The one button a row leads with. A PR ready to merge comes first, then a Claude session already open for what the
 * ticket needs now, then opening one.
 */
export function primaryAction(
  item: IntakeItem,
  items: readonly IntakeItem[],
  sessions: OpenSessions,
): PrimaryAction | null {
  const purpose = launchPurpose(item);
  if (purpose === null) return null;
  const merge = mergeablePullRequest(item, items);
  if (merge) return { kind: 'merge', ...merge };
  if (sessions[item.id]?.includes(purpose)) return { kind: 'resume', purpose };
  return { kind: 'launch', purpose };
}

/** The primary button's label and icon. `iconAfter` puts the icon after the label: "Start ▷", "Resume ▷". */
export function primaryPresentation(action: PrimaryAction): { label: string; icon: IconName; iconAfter?: true } {
  switch (action.kind) {
    case 'merge':
      return { label: 'Merge PR', icon: 'merge' };
    case 'resume':
      return { label: 'Resume', icon: 'play', iconAfter: true };
    case 'launch':
      return action.purpose === 'qa'
        ? { label: 'QA', icon: 'check' }
        : { label: 'Start', icon: 'play', iconAfter: true };
  }
}
