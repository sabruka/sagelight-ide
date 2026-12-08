import { z } from 'zod';
import { itemId, MERGE_METHODS, type IntakeItem, type IsoDate, type MergeMethod } from '@shared/domain';
import { fingerprint } from '../../domain/fingerprint';
import type { CiState, GithubIssueMetadata, GithubPrMetadata, ReviewDecision } from '../../domain/metadata';
import { SourceNeedsSetupError, type ItemSource } from '../../domain/ports';
import { ExecError, execFileText, type Exec } from './exec';
import { commentsQuery, loginKey, parseComments, unansweredFrom } from './unanswered-comments';

// One round trip for all three searches. `user-review-requested` leaves out team review requests, which are
// usually CODEOWNERS fan-out rather than work waiting on the owner.
const QUERY = `
query($reviewQuery: String!, $authoredQuery: String!, $assignedQuery: String!) {
  reviewRequested: search(query: $reviewQuery, type: ISSUE, first: 50) { nodes { ...pr } }
  authored: search(query: $authoredQuery, type: ISSUE, first: 50) { nodes { ...pr } }
  assigned: search(query: $assignedQuery, type: ISSUE, first: 50) {
    nodes { ... on Issue { number title url updatedAt body repository { nameWithOwner } comments { totalCount } } }
  }
}
fragment pr on PullRequest {
  number title url createdAt updatedAt body state isDraft reviewDecision mergeStateStatus baseRefName headRefName
  repository { nameWithOwner squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed }
  author { login }
  comments { totalCount }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
  latestOpinionatedReviews(first: 25, writersOnly: true) { nodes { state submittedAt author { login } } }
}`;

const SEARCHES = {
  reviewQuery: 'is:pr is:open user-review-requested:@me archived:false',
  authoredQuery: 'is:pr is:open author:@me archived:false',
  assignedQuery: 'is:issue is:open assignee:@me archived:false',
};

const common = {
  number: z.number().int(),
  title: z.string(),
  url: z.string().startsWith('https://'),
  updatedAt: z.iso.datetime(),
  body: z.string().nullable(),
  repository: z.object({ nameWithOwner: z.string().regex(/^[^/\s]+\/[^/\s]+$/) }),
  comments: z.object({ totalCount: z.number().int() }),
};

const reviewNode = z.object({
  state: z.string(),
  submittedAt: z.iso.datetime().nullable(),
  author: z.object({ login: z.string() }).nullable(),
});

const prNode = z.object({
  ...common,
  createdAt: z.iso.datetime(),
  state: z.string(),
  isDraft: z.boolean(),
  reviewDecision: z.enum(['APPROVED', 'CHANGES_REQUESTED', 'REVIEW_REQUIRED']).nullable(),
  // A string, not an enum: a state GitHub adds later must not break the whole source.
  mergeStateStatus: z.string(),
  baseRefName: z.string(),
  headRefName: z.string(),
  repository: common.repository.extend({
    squashMergeAllowed: z.boolean(),
    mergeCommitAllowed: z.boolean(),
    rebaseMergeAllowed: z.boolean(),
  }),
  author: z.object({ login: z.string() }).nullable(),
  latestOpinionatedReviews: z.object({ nodes: z.array(reviewNode.nullable()) }),
  commits: z.object({
    nodes: z.array(
      z.object({
        commit: z.object({
          statusCheckRollup: z
            .object({ state: z.enum(['SUCCESS', 'FAILURE', 'ERROR', 'PENDING', 'EXPECTED']) })
            .nullable(),
        }),
      }),
    ),
  }),
});

const issueNode = z.object(common);

const responseSchema = z.object({
  data: z.object({
    reviewRequested: z.object({ nodes: z.array(prNode.nullable()) }),
    authored: z.object({ nodes: z.array(prNode.nullable()) }),
    assigned: z.object({ nodes: z.array(issueNode.nullable()) }),
  }),
});

type PrNode = z.infer<typeof prNode>;
type IssueNode = z.infer<typeof issueNode>;
type ReviewNode = z.infer<typeof reviewNode>;

const CI: Record<string, CiState> = {
  SUCCESS: 'passing',
  FAILURE: 'failing',
  ERROR: 'failing',
  PENDING: 'pending',
  EXPECTED: 'pending',
};

const REVIEW: Record<string, ReviewDecision> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes-requested',
  REVIEW_REQUIRED: 'review-required',
};

/** Review states that set a reviewer's opinion. A later comment leaves an approval standing. */
const OPINIONS = new Set(['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED']);

const submitted = (review: ReviewNode): number => (review.submittedAt ? Date.parse(review.submittedAt) : 0);

/** Logins whose latest opinion approves. A later change request or a dismissal takes the approval back. */
function approvers(reviews: readonly (ReviewNode | null)[]): string[] {
  const latest = new Map<string, ReviewNode>();
  for (const review of reviews) {
    if (!review?.author || !OPINIONS.has(review.state)) continue;
    const seen = latest.get(review.author.login);
    if (!seen || submitted(review) >= submitted(seen)) latest.set(review.author.login, review);
  }
  return [...latest].flatMap(([login, review]) => (review.state === 'APPROVED' ? [login] : []));
}

/** The first prose paragraph of a markdown body, without headings, comments or link targets. */
export function excerpt(body: string | null, max = 280): string {
  const paragraphs = (body ?? '').replace(/<!--[\s\S]*?-->/g, '').split(/\n\s*\n/);
  const text =
    paragraphs
      .map((p) =>
        p
          .replace(/^#+\s.*$/gm, '')
          .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
          .replace(/[*_`>#]/g, '')
          .replace(/\s+/g, ' ')
          .trim(),
      )
      .find((p) => p.length > 0) ?? '';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function base(node: PrNode | IssueNode, kind: 'github-pr' | 'github-issue', metadata: IntakeItem['metadata']) {
  const externalId = `${node.repository.nameWithOwner}#${node.number}`;
  const updatedAt = new Date(node.updatedAt).toISOString() as IsoDate;
  return {
    id: itemId(kind, externalId),
    kind,
    sourceId: 'github',
    externalId,
    title: node.title,
    summary: excerpt(node.body),
    url: node.url,
    workspaceKey: node.repository.nameWithOwner,
    metadata,
    updatedAt,
    fingerprint: fingerprint({ updatedAt, metadata }),
  } satisfies IntakeItem;
}

const reviewerKey = loginKey;

/** Approvers that count and ignored ones, and GitHub's decision without the ignored approvals. */
function review(node: PrNode, ignored: ReadonlySet<string>) {
  const latest = approvers(node.latestOpinionatedReviews.nodes);
  const approvedBy = latest.filter((login) => !ignored.has(reviewerKey(login)));
  const ignoredApprovers = latest.filter((login) => ignored.has(reviewerKey(login)));
  const decision = node.reviewDecision ? REVIEW[node.reviewDecision]! : null;
  // GitHub counted the ignored approvals; without them, nobody has approved yet.
  const onlyIgnored = approvedBy.length === 0 && ignoredApprovers.length > 0;
  return {
    approvedBy,
    ignoredApprovers,
    decision: decision === 'approved' && onlyIgnored ? ('review-required' as const) : decision,
  };
}

function pullRequest(
  node: PrNode,
  role: GithubPrMetadata['role'],
  ignored: ReadonlySet<string>,
  waiting: readonly string[] = [],
): IntakeItem {
  const rollup = node.commits.nodes[0]?.commit.statusCheckRollup;
  const { approvedBy, ignoredApprovers, decision } = review(node, ignored);
  const { squashMergeAllowed, mergeCommitAllowed, rebaseMergeAllowed } = node.repository;
  const allowed: Record<MergeMethod, boolean> = {
    squash: squashMergeAllowed,
    merge: mergeCommitAllowed,
    rebase: rebaseMergeAllowed,
  };
  const metadata: GithubPrMetadata = {
    repo: node.repository.nameWithOwner,
    number: node.number,
    role,
    author: node.author?.login ?? null,
    ci: rollup ? CI[rollup.state]! : null,
    reviewDecision: decision,
    draft: node.isDraft,
    comments: node.comments.totalCount,
    approvedBy: approvedBy.join(','),
    approvals: approvedBy.length,
    ignoredApprovers: ignoredApprovers.join(','),
    unanswered: waiting.length,
    unansweredFrom: [...new Set(waiting)].join(','),
    mergeState: node.mergeStateStatus.toLowerCase(),
    mergeMethods: MERGE_METHODS.filter((method) => allowed[method]).join(','),
    baseRef: node.baseRefName,
    branch: node.headRefName,
    createdAt: new Date(node.createdAt).toISOString(),
  };
  return base(node, 'github-pr', metadata);
}

function issue(node: IssueNode): IntakeItem {
  const metadata: GithubIssueMetadata = {
    repo: node.repository.nameWithOwner,
    number: node.number,
    comments: node.comments.totalCount,
  };
  return base(node, 'github-issue', metadata);
}

function setupHint(error: unknown): string | null {
  if (!(error instanceof ExecError)) return null;
  if (error.code === 'ENOENT') return 'Install the GitHub CLI (https://cli.github.com), then run `gh auth login`.';
  if (error.code === 4 || /gh auth login|not logged in/i.test(error.stderr))
    return 'Run `gh auth login` in a terminal.';
  return null;
}

export interface GhSourceDeps {
  exec?: Exec;
  /** Logins whose approvals do not count (`settings.ignoredReviewers`), read on every fetch. */
  ignoredReviewers?: () => readonly string[];
}

/** Review requests, the owner's open PRs (with CI, review and merge state) and issues assigned to the owner, via `gh`. */
export class GhSource implements ItemSource {
  readonly id = 'github';
  private readonly exec: Exec;
  private readonly ignoredReviewers: () => readonly string[];

  constructor({ exec = execFileText, ignoredReviewers = () => [] }: GhSourceDeps = {}) {
    this.exec = exec;
    this.ignoredReviewers = ignoredReviewers;
  }

  async fetch(signal: AbortSignal): Promise<IntakeItem[]> {
    const args = ['api', 'graphql', '-f', `query=${QUERY}`];
    for (const [name, value] of Object.entries(SEARCHES)) args.push('-f', `${name}=${value}`);
    let stdout: string;
    try {
      ({ stdout } = await this.exec('gh', args, { signal }));
    } catch (error) {
      const hint = setupHint(error);
      throw hint ? new SourceNeedsSetupError(hint) : error;
    }
    const { data } = responseSchema.parse(JSON.parse(stdout));
    // Search lags a merge by a while, but `state` is live: a PR merged a moment ago leaves on this refresh.
    const open = (n: PrNode | null): n is PrNode => n?.state === 'OPEN';
    const ignored = new Set(this.ignoredReviewers().map(reviewerKey));
    const reviewing = data.reviewRequested.nodes.filter(open);
    const authored = data.authored.nodes.filter(open);
    const approved = [...reviewing, ...authored].filter((n) => review(n, ignored).decision === 'approved');
    const waiting = await this.unanswered(approved, ignored, signal);
    const items = [
      ...reviewing.map((n) => pullRequest(n, 'review-requested', ignored, waiting.get(n.url))),
      ...authored.map((n) => pullRequest(n, 'author', ignored, waiting.get(n.url))),
      ...data.assigned.nodes.flatMap((n) => (n ? [issue(n)] : [])),
    ];
    return [...new Map(items.map((item) => [item.id, item])).values()];
  }

  /** Who each approved PR waits on, by URL. Empty when GitHub cannot say: a PR then shows nothing unanswered. */
  private async unanswered(
    prs: readonly PrNode[],
    ignored: ReadonlySet<string>,
    signal: AbortSignal,
  ): Promise<Map<string, string[]>> {
    const unique = [...new Map(prs.map((pr) => [pr.url, pr])).values()];
    if (unique.length === 0) return new Map();
    const asked = unique.map((pr) => ({ repo: pr.repository.nameWithOwner, number: pr.number }));
    try {
      const { stdout } = await this.exec('gh', ['api', 'graphql', '-f', `query=${commentsQuery(asked)}`], { signal });
      const answers = parseComments(stdout, unique.length);
      return new Map(
        unique.flatMap((pr, index) => {
          const comments = answers[index];
          return comments ? [[pr.url, unansweredFrom(comments, ignored)] as const] : [];
        }),
      );
    } catch (error) {
      if (signal.aborted) throw error;
      console.warn('[github] could not read comments on approved PRs', error);
      return new Map();
    }
  }
}
