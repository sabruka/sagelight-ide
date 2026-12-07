import { z } from 'zod';
import { itemId, type InboxItem, type IsoDate } from '@shared/domain';
import { fingerprint } from '../../domain/fingerprint';
import type { CiState, GithubIssueMetadata, GithubPrMetadata, ReviewDecision } from '../../domain/metadata';
import { SourceNeedsSetupError, type ItemSource } from '../../domain/ports';
import { ExecError, execFileText, type Exec } from './exec';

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
  number title url updatedAt body isDraft reviewDecision
  repository { nameWithOwner }
  author { login }
  comments { totalCount }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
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

const prNode = z.object({
  ...common,
  isDraft: z.boolean(),
  reviewDecision: z.enum(['APPROVED', 'CHANGES_REQUESTED', 'REVIEW_REQUIRED']).nullable(),
  author: z.object({ login: z.string() }).nullable(),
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

function base(node: PrNode | IssueNode, kind: 'github-pr' | 'github-issue', metadata: InboxItem['metadata']) {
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
  } satisfies InboxItem;
}

function pullRequest(node: PrNode, role: GithubPrMetadata['role']): InboxItem {
  const rollup = node.commits.nodes[0]?.commit.statusCheckRollup;
  const metadata: GithubPrMetadata = {
    repo: node.repository.nameWithOwner,
    number: node.number,
    role,
    author: node.author?.login ?? null,
    ci: rollup ? CI[rollup.state]! : null,
    reviewDecision: node.reviewDecision ? REVIEW[node.reviewDecision]! : null,
    draft: node.isDraft,
    comments: node.comments.totalCount,
  };
  return base(node, 'github-pr', metadata);
}

function issue(node: IssueNode): InboxItem {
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

/** Review requests, the owner's open PRs (with CI and review state) and issues assigned to the owner, via `gh`. */
export class GhSource implements ItemSource {
  readonly id = 'github';

  constructor(private readonly exec: Exec = execFileText) {}

  async fetch(signal: AbortSignal): Promise<InboxItem[]> {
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
    const items = [
      ...data.reviewRequested.nodes.flatMap((n) => (n ? [pullRequest(n, 'review-requested')] : [])),
      ...data.authored.nodes.flatMap((n) => (n ? [pullRequest(n, 'author')] : [])),
      ...data.assigned.nodes.flatMap((n) => (n ? [issue(n)] : [])),
    ];
    return [...new Map(items.map((item) => [item.id, item])).values()];
  }
}
