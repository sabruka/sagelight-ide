// A row's primary action (Review Comments, Merge, Mark Ready for Review, Resume, QA, Start or Remove from Intake) and the
// other actions under its +. Main checks the same launch rules (launch-service.ts) before it plans anything, and
// GitHub's own checks before it merges.

import {
  TERMINAL_APPS,
  type IntakeItem,
  type IsoDate,
  type LaunchPurpose,
  type MergeMethod,
  type OpenSessions,
  type TerminalApp,
} from '@shared/domain';
import { jiraKeysOf, parentTicketOf, projectsOf } from '@shared/jira-keys';
import { ticketFinished } from '@shared/tickets';
import { flowNeighbours, ideStatusOf, isStepOnly, NEXT_STATUS, type FlowStep, type MoveTarget } from '@shared/statuses';
import type { IconName } from '../../ui/Icon';
import { mergeAvailability, offersClose } from './merge';
import { readUnanswered } from './metadata';

/** Start runs the owner's pick-up skill on a Jira ticket, or Claude's own prompt on a Slack message. */
export const offersStart = (item: Pick<IntakeItem, 'kind'>): boolean => item.kind === 'jira' || item.kind === 'slack';

export const TERMINAL_APP_LABEL: Record<TerminalApp, string> = { iterm: 'iTerm', herdr: 'Herdr', native: 'Workspace' };

/**
 * What Claude would open for: QA on a ticket In QA (or a status the owner translates to it), else Start. Null where
 * Claude opens for nothing.
 */
export function launchPurpose(item: IntakeItem): LaunchPurpose | null {
  if (!offersStart(item)) return null;
  return item.kind === 'jira' && ideStatusOf(item) === 'in-qa' ? 'qa' : 'pick-up';
}

/** The PRs in Intake whose title or branch names the ticket's key: `PLAT-482 Fix login`, `plat-482-fix-login`. */
export function linkedPullRequests(ticket: IntakeItem, items: readonly IntakeItem[]): IntakeItem[] {
  if (ticket.kind !== 'jira') return [];
  const [key] = jiraKeysOf(ticket, new Set());
  const projects = projectsOf([ticket]);
  return items.filter((item) => item.kind === 'github-pr' && jiraKeysOf(item, projects).includes(key!));
}

const humanApprovals = (pr: IntakeItem): number =>
  typeof pr.metadata.approvals === 'number' ? pr.metadata.approvals : 0;

/**
 * The PR a ticket In Review (or a status the owner translates to it) can merge now: linked, approved by a person (ignored reviewers don't count), and one
 * GitHub would merge. Its first allowed method, in MERGE_METHODS order.
 */
export function mergeablePullRequest(
  ticket: IntakeItem,
  items: readonly IntakeItem[],
): { pr: IntakeItem; method: MergeMethod } | null {
  if (ticket.kind !== 'jira' || ideStatusOf(ticket) !== 'in-review') return null;
  for (const pr of linkedPullRequests(ticket, items)) {
    const availability = mergeAvailability(pr);
    if (humanApprovals(pr) > 0 && 'methods' in availability && availability.methods[0]) {
      return { pr, method: availability.methods[0] };
    }
  }
  return null;
}

export type PrimaryAction =
  /** The PR row itself, or a ticket's linked PR. */
  | { kind: 'merge'; pr: IntakeItem; method: MergeMethod }
  /** A PR row GitHub would refuse to merge: Merge shows disabled, with the reason on hover. */
  | { kind: 'merge-blocked'; reason: string }
  /** The owner's own draft. */
  | { kind: 'mark-ready'; pr: IntakeItem }
  | { kind: 'resume'; purpose: LaunchPurpose }
  | { kind: 'launch'; purpose: LaunchPurpose }
  /** A Done (or Won't Do) ticket the owner added: Remove from Intake leads, and `under`, what led before, goes under the +. */
  | { kind: 'remove'; under: Extract<PrimaryAction, { kind: 'resume' | 'launch' }> | null }
  /**
   * The owner's own PR with comments waiting on them: Claude answers them in the session open on `into` (its parent
   * ticket, or the PR itself), else in a new one. `under`, what led before, goes under the +.
   */
  | { kind: 'review-comments'; pr: IntakeItem; into: IntakeItem | null; under: PullRequestLead };

/** What a PR row leads with when no comments wait on the owner. */
type PullRequestLead = Extract<PrimaryAction, { kind: 'merge' | 'merge-blocked' | 'mark-ready' }>;

/**
 * The ticket a PR nests under while a Claude session is open on it, whatever that session was opened for: the PR's
 * Claude actions go there as a new message (launch-service.ts `sessionFor`), and its row offers Resume for it.
 */
export function parentSession(
  item: IntakeItem,
  items: readonly IntakeItem[],
  sessions: OpenSessions,
): IntakeItem | null {
  const ticket = parentTicketOf(item, items);
  return ticket && (sessions[ticket.id]?.length ?? 0) > 0 ? ticket : null;
}

/**
 * Where a PR's Claude action for `purpose` goes, as main decides it: the item whose open session takes it, its parent
 * ticket first, then the PR's own session for `purpose`; null for a new session.
 */
function claudeInto(
  pr: IntakeItem,
  purpose: LaunchPurpose,
  items: readonly IntakeItem[],
  sessions: OpenSessions,
): IntakeItem | null {
  return parentSession(pr, items, sessions) ?? (sessions[pr.id]?.includes(purpose) ? pr : null);
}

/**
 * A PR row leads with Merge, or Mark Ready for Review on the owner's draft; someone else's draft has none. The owner's
 * own PR with comments waiting on them leads with Review Comments over either.
 */
function pullRequestAction(pr: IntakeItem, items: readonly IntakeItem[], sessions: OpenSessions): PrimaryAction | null {
  const lead = pullRequestLead(pr);
  if (lead === null || pr.metadata.role !== 'author' || readUnanswered(pr.metadata).count === 0) return lead;
  return { kind: 'review-comments', pr, into: claudeInto(pr, 'review-comments', items, sessions), under: lead };
}

/** Mark Ready on the owner's draft, nothing on someone else's, else Merge: enabled while GitHub would merge. */
function pullRequestLead(pr: IntakeItem): PullRequestLead | null {
  if (pr.metadata.draft === true) return pr.metadata.role === 'author' ? { kind: 'mark-ready', pr } : null;
  const availability = mergeAvailability(pr);
  if ('blocked' in availability) return { kind: 'merge-blocked', reason: availability.blocked };
  return { kind: 'merge', pr, method: availability.methods[0]! };
}

/**
 * The one button a row leads with. A PR row: Review Comments, then Merge or Mark Ready. A ticket: its PR ready to
 * merge first, then Remove from Intake on a finished ticket the owner added (`addedAt`), then a Claude session already
 * open for what the ticket needs now, then opening one.
 */
export function primaryAction(
  item: IntakeItem,
  items: readonly IntakeItem[],
  sessions: OpenSessions,
  addedAt: IsoDate | null = null,
): PrimaryAction | null {
  if (item.kind === 'github-pr') return pullRequestAction(item, items, sessions);
  const purpose = launchPurpose(item);
  if (purpose === null) return null;
  const merge = mergeablePullRequest(item, items);
  if (merge) return { kind: 'merge', ...merge };
  const launch = sessions[item.id]?.includes(purpose)
    ? ({ kind: 'resume', purpose } as const)
    : ({ kind: 'launch', purpose } as const);
  return item.kind === 'jira' && addedAt !== null && ticketFinished(item) ? { kind: 'remove', under: launch } : launch;
}

/** What the + next to the primary offers. */
export type MoreAction =
  | { type: 'merge'; method: MergeMethod }
  /** Merge, under the + when Review Comments leads a PR GitHub would refuse to merge: shown disabled, saying why. */
  | { type: 'merge-blocked'; reason: string }
  /** Mark Ready for Review, under the + when Review Comments leads the owner's draft. */
  | { type: 'mark-ready' }
  | { type: 'copy-review-request' }
  | { type: 'close' }
  | { type: 'close-wont-do' }
  /** Move Ticket to In Review, Move to In QA, or Close Ticket as Done; `assign` asks who to hand it to first (Move to In QA and Assign). */
  | { type: 'move-ticket'; to: MoveTarget; assign?: true }
  /**
   * A step along Backlog → Selected for Development → In Development → In Review → In QA → Done, through the Jira API
   * only: `back` for the step before. `needsApi` when the API is not set up for the ticket's site: shown, greyed out.
   */
  | { type: 'step-ticket'; to: FlowStep; back: boolean; needsApi?: true }
  /** Assign To…: hands the ticket to someone on its sprint board, or to nobody, without moving it. */
  | { type: 'assign-ticket' }
  | { type: 'remove' }
  /** Resume, when Remove from Intake leads a finished ticket the owner added. */
  | { type: 'resume'; purpose: LaunchPurpose }
  /** Start or QA in a worker app other than the one Settings names; Review in the one picked. */
  | { type: 'launch-with'; purpose: LaunchPurpose; app: TerminalApp }
  /** Review on a PR nested under a ticket with a Claude session open: sent to that session as a new message. */
  | { type: 'send'; purpose: LaunchPurpose; ticket: IntakeItem };

/** A PR someone asked the owner to review: the + opens Claude to review it. */
export const offersReview = (item: IntakeItem): boolean =>
  item.kind === 'github-pr' && item.metadata.role === 'review-requested';

/**
 * The +'s actions: what Review Comments took the lead from, first: every merge method, Mark Ready for Review, or Merge
 * disabled; Resume Review Comments while that session is open (`open`: the purposes of the item's open sessions); on a
 * PR someone asked the owner to review, Resume when its review session is open, else Review in the session open on the
 * ticket it nests under (`parent`), else Review with each worker app; then, on a PR row, the repo's merge methods the
 * primary doesn't use (none while GitHub would refuse), then
 * Copy Review Request Message on every PR, then Close on the owner's own PR; Move Ticket to In Review on a Jira ticket
 * In Progress, Move to In QA on one In Review, or Close Ticket as Done on one In QA (each read with the owner's status
 * translations); else the step forward along the flow (Backlog to Selected for Development to In Development), then
 * the step back; then Assign To… and Close Ticket as Won't Do on every Jira ticket. Steps need the Jira API for the
 * ticket's site (`jiraSite`), and show greyed out without it; Remove on an item the owner added (`addedAt`), unless
 * it leads, and then Resume first when a session is open; last, when Start or QA leads (or would, but for Remove), Start
 * (or QA) with each worker app, for a launch in a different one than Settings names.
 */
export function moreActions(
  item: IntakeItem,
  primary: PrimaryAction | null,
  addedAt: IsoDate | null,
  jiraSite: string | null = null,
  open: readonly LaunchPurpose[] = [],
  parent: IntakeItem | null = null,
): MoreAction[] {
  const actions: MoreAction[] = [];
  const under = primary?.kind === 'remove' ? primary.under : primary;
  if (primary?.kind === 'remove' && under?.kind === 'resume') actions.push({ type: 'resume', purpose: under.purpose });
  if (primary?.kind === 'review-comments') actions.push(...leadUnder(item, primary.under));
  if (open.includes('review-comments')) actions.push({ type: 'resume', purpose: 'review-comments' });
  if (offersReview(item)) {
    if (open.includes('review')) actions.push({ type: 'resume', purpose: 'review' });
    else if (parent) actions.push({ type: 'send', purpose: 'review', ticket: parent });
    else for (const app of TERMINAL_APPS) actions.push({ type: 'launch-with', purpose: 'review', app });
  }
  if (item.kind === 'github-pr') {
    const availability = mergeAvailability(item);
    if ('methods' in availability && primary?.kind === 'merge') {
      for (const method of availability.methods) if (method !== primary.method) actions.push({ type: 'merge', method });
    }
    actions.push({ type: 'copy-review-request' });
    if (offersClose(item)) actions.push({ type: 'close' });
  }
  if (item.kind === 'jira') {
    const from = ideStatusOf(item);
    const { next, previous } = flowNeighbours(from);
    const needsApi = apiHandles(item, jiraSite) ? {} : { needsApi: true as const };
    const move = from === null ? undefined : NEXT_STATUS[from];
    if (move) actions.push({ type: 'move-ticket', to: move });
    if (move === 'in-qa') actions.push({ type: 'move-ticket', to: move, assign: true });
    if (next && isStepOnly(from, next)) actions.push({ type: 'step-ticket', to: next, back: false, ...needsApi });
    if (previous) actions.push({ type: 'step-ticket', to: previous, back: true, ...needsApi });
    actions.push({ type: 'assign-ticket' }, { type: 'close-wont-do' });
  }
  if (addedAt !== null && primary?.kind !== 'remove') actions.push({ type: 'remove' });
  if (under?.kind === 'launch') {
    for (const app of TERMINAL_APPS) actions.push({ type: 'launch-with', purpose: under.purpose, app });
  }
  return actions;
}

/** A PR row's lead, under the + once Review Comments took its place. */
function leadUnder(pr: IntakeItem, lead: PullRequestLead): MoreAction[] {
  switch (lead.kind) {
    case 'merge': {
      const availability = mergeAvailability(pr);
      return 'methods' in availability ? availability.methods.map((method) => ({ type: 'merge', method })) : [];
    }
    case 'merge-blocked':
      return [{ type: 'merge-blocked', reason: lead.reason }];
    case 'mark-ready':
      return [{ type: 'mark-ready' }];
  }
}

/** The Jira API is set up for the ticket's own site. */
function apiHandles(item: IntakeItem, jiraSite: string | null): boolean {
  if (jiraSite === null) return false;
  try {
    return new URL(item.url).host.toLowerCase() === jiraSite;
  } catch {
    return false;
  }
}

/** What the button or menu item that opens Claude for a purpose reads. */
export const LAUNCH_LABEL: Record<LaunchPurpose, string> = {
  'pick-up': 'Start',
  qa: 'QA',
  review: 'Review',
  'review-comments': 'Review Comments',
};

/** The primary button's label and icon. Every primary reads "Label ▷": the icon goes after the label. */
export function primaryPresentation(action: PrimaryAction, item: IntakeItem): { label: string; icon: IconName } {
  switch (action.kind) {
    case 'merge':
    case 'merge-blocked':
      return { label: item.kind === 'github-pr' ? 'Merge' : 'Merge PR', icon: 'play' };
    case 'mark-ready':
      return { label: 'Mark Ready for Review', icon: 'play' };
    case 'resume':
      return { label: 'Resume', icon: 'play' };
    case 'launch':
      return { label: LAUNCH_LABEL[action.purpose], icon: 'play' };
    case 'remove':
      return { label: 'Remove from Intake', icon: 'x' };
    case 'review-comments':
      return { label: LAUNCH_LABEL['review-comments'], icon: 'play' };
  }
}

const PURPOSE_HINT: Record<LaunchPurpose, string> = {
  'pick-up': 'open Claude on',
  qa: 'open Claude to QA',
  review: 'open Claude to review',
  'review-comments': 'open Claude to answer the comments on',
};

/** What the primary does, for its tooltip and the Factory's menu: "open Claude on PLAT-482". */
export function primaryHint(action: PrimaryAction, item: IntakeItem): string {
  const subject = item.kind === 'jira' ? item.externalId : 'this message';
  switch (action.kind) {
    case 'merge':
      return `merge ${action.pr.externalId}`;
    case 'merge-blocked':
      return action.reason;
    case 'mark-ready':
      return `mark ${action.pr.externalId} ready for review`;
    case 'resume':
      return `switch to the Claude session open on ${subject}`;
    case 'launch':
      return `${PURPOSE_HINT[action.purpose]} ${subject}`;
    case 'remove':
      return `it is finished: take ${subject} out of Intake`;
    case 'review-comments':
      if (action.into === null) return `${PURPOSE_HINT['review-comments']} ${action.pr.externalId}`;
      return action.into === action.pr
        ? 'have its Claude session answer the comments waiting on you'
        : `have ${action.into.externalId}'s Claude session answer the comments waiting on you`;
  }
}
