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
  /** Comma-separated logins whose latest review approves. */
  approvedBy: string;
  approvals: number;
  /** GitHub's `mergeStateStatus`, lowercased: clean, blocked, behind, dirty, unstable, has_hooks, draft or unknown. */
  mergeState: string;
  /** The repo's allowed merge methods, comma-separated in MERGE_METHODS order. */
  mergeMethods: string;
  baseRef: string;
  /** When the PR was opened, ISO 8601. */
  createdAt: string;
};

export type GithubIssueMetadata = {
  repo: string;
  number: number;
  comments: number;
};

export type JiraMetadata = {
  key: string;
  status: string;
  priority: string | null;
  sprint: string | null;
  /** `YYYY-MM-DD` */
  due: string | null;
  assignment: 'assigned' | 'unassigned';
};

export type SlackMetadata = {
  channel: string;
  channelId: string;
  sender: string;
  isDm: boolean;
  replyCount: number;
  /** Posted in one of the on-call channels (`settings.onCall.channels`). */
  onCall: boolean;
};

export const toIsoDate = (date: Date): IsoDate => date.toISOString() as IsoDate;
