// The metadata keys each source writes and the heuristic and renderer read. One place, so a rename is one edit.

import type { IsoDate } from '@shared/domain';

export type CiState = 'passing' | 'failing' | 'pending';
export type ReviewDecision = 'approved' | 'changes-requested' | 'review-required';

export type GithubPrMetadata = {
  repo: string;
  number: number;
  role: 'review-requested' | 'author';
  author: string | null;
  ci: CiState | null;
  reviewDecision: ReviewDecision | null;
  draft: boolean;
  comments: number;
  /** Comma-separated logins whose latest review approves, leaving out the ignored reviewers. */
  approvedBy: string;
  approvals: number;
  /** Comma-separated ignored reviewers (`settings.ignoredReviewers`) whose latest review approves. Not counted. */
  ignoredApprovers: string;
  /**
   * On the owner's own PR out of draft, and on any approved PR, the comments still waiting on its author: unresolved
   * threads, reviews with something to say and conversation comments from anyone but the author (bots included, ignored
   * reviewers not) the author has not reacted to or answered. 0 on any other PR, or when GitHub could not say.
   */
  unanswered: number;
  /** Comma-separated logins who left them, each once. */
  unansweredFrom: string;
  /** GitHub's `mergeStateStatus`, lowercased: clean, blocked, behind, dirty, unstable, has_hooks, draft or unknown. */
  mergeState: string;
  /** The repo's allowed merge methods, comma-separated in MERGE_METHODS order. */
  mergeMethods: string;
  baseRef: string;
  /** The PR's own branch. Intake links a Jira ticket to the PR whose branch or title names its key. */
  branch: string;
  /** When the PR was opened, ISO 8601. */
  createdAt: string;
};

export type GithubIssueMetadata = {
  repo: string;
  number: number;
  comments: number;
};

/** A Jira issue key as Jira writes it, such as PLAT-482. */
export const JIRA_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

export type JiraMetadata = {
  key: string;
  status: string;
  /** Jira's category for the status, whatever the board calls it; null when unknown. */
  statusCategory: 'to-do' | 'in-progress' | 'done' | null;
  /** The issue type's name (Story, Bug, Task…); null when unknown. Absent on tickets stored before Sagelight kept it. */
  issueType?: string | null;
  /** The ticket's Flagged field is set. */
  flagged: boolean;
  /** Jira's Development field shows the ticket's pull requests merged (state MERGED). Absent on older tickets. */
  pullRequestsMerged?: boolean;
  priority: string | null;
  sprint: string | null;
  /** `YYYY-MM-DD` */
  due: string | null;
  assignment: 'assigned' | 'unassigned';
  /**
   * Display name of whoever holds the ticket when it is someone other than the owner; null when the owner holds it or
   * nobody does. Absent on tickets stored before Sagelight kept it.
   */
  assignedTo?: string | null;
  /**
   * Jira reports no assignee: nobody holds the ticket, ready to pick up or not. Absent on tickets stored before
   * Sagelight kept it.
   */
  noAssignee: boolean;
};

export type SlackMetadata = {
  channel: string;
  channelId: string;
  sender: string;
  isDm: boolean;
  /** @mentions the owner. Absent on items stored before Sagelight kept it. */
  mention?: boolean;
  replyCount: number;
  /** Posted in one of the on-call channels (`settings.onCall.channels`). */
  onCall: boolean;
  /** Asks for a review (PR, doc, spike, design), in a review channel (`settings.support.channels`), a DM or a mention. */
  reviewRequest: boolean;
  /**
   * 0–100: how sure the scout is that the message needs the owner; 25 or more. Absent on items stored before the scout
   * scored them, which always show.
   */
  certainty?: number;
  /** One line: why that certainty. */
  certaintyReason?: string;
};

export const ALERT_TYPES = ['datadog-monitor', 'datadog-incident', 'sentry-issue'] as const;
export type AlertType = (typeof ALERT_TYPES)[number];
export type AlertProvider = 'datadog' | 'sentry';

export type AlertMetadata = {
  provider: AlertProvider;
  alertType: AlertType;
  /** The monitor id, incident id or Sentry short id. */
  alertId: string;
  /** Monitor priority (P1–P5), incident severity (SEV-1…) or Sentry level; null when it has none. */
  severity: string | null;
  /** The configured team the alert belongs to. */
  team: string;
  /** Monitor state (Alert, Warn), incident state (active, stable) or Sentry status (unresolved). */
  status: string;
};

export const toIsoDate = (date: Date): IsoDate => date.toISOString() as IsoDate;
