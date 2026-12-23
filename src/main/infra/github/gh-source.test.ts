import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { SourceNeedsSetupError } from '../../domain/ports';
import { expectContractItems } from '../../domain/testing/item-source-contract';
import { ExecError, type Exec } from './exec';
import { excerpt, GhSource } from './gh-source';

const fixture = readFileSync(join(import.meta.dirname, 'fixtures', 'search.json'), 'utf8');
const replying =
  (stdout: string): Exec =>
  async () => ({ stdout, stderr: '' });
const failing =
  (error: Error): Exec =>
  async () => {
    throw error;
  };
const fetch = (exec: Exec) => new GhSource({ exec }).fetch(new AbortController().signal);

/** A response holding only the fixture's approved PR (acme/web#88), with `patch` applied. */
function authoredPr(patch: Record<string, unknown>): string {
  const { data } = JSON.parse(fixture) as { data: { authored: { nodes: Record<string, unknown>[] } } };
  const node = { ...data.authored.nodes[0], ...patch };
  return JSON.stringify({
    data: { reviewRequested: { nodes: [] }, authored: { nodes: [node] }, assigned: { nodes: [] } },
  });
}

describe('GhSource', () => {
  it('meets the ItemSource contract', async () => {
    expectContractItems('github', await fetch(replying(fixture)));
  });

  it('turns review requests, the owner’s PRs and assigned issues into items', async () => {
    const items = await fetch(replying(fixture));

    expect(items.map((i) => [i.kind, i.externalId, i.metadata.role ?? null])).toEqual([
      ['github-pr', 'acme/billing#412', 'review-requested'],
      ['github-pr', 'acme/web#88', 'author'],
      ['github-pr', 'acme/web#91', 'author'],
      ['github-issue', 'acme/billing#7', null],
    ]);
    expect(items[0]).toMatchObject({
      title: 'Add retry budget to the invoice exporter',
      summary: 'Adds a retry budget so the exporter stops hammering the ledger API during outages.',
      url: 'https://github.com/acme/billing/pull/412',
      workspaceKey: 'acme/billing',
      updatedAt: '2026-12-05T18:52:20.000Z',
      metadata: { ci: 'failing', reviewDecision: null, author: 'dana-invented', draft: false },
    });
    expect(items[1]?.metadata).toMatchObject({ ci: 'passing', reviewDecision: 'approved' });
    expect(items[2]?.metadata).toMatchObject({ ci: null, reviewDecision: 'changes-requested', draft: true });
  });

  it('reads approvers, merge state, allowed merge methods and the base branch', async () => {
    const [review, approved, draft] = await fetch(replying(fixture));

    expect(review?.metadata).toMatchObject({
      approvedBy: 'sam-invented',
      approvals: 1,
      mergeState: 'blocked',
      mergeMethods: 'squash,merge',
      baseRef: 'main',
    });
    expect(approved?.metadata).toMatchObject({
      approvedBy: 'alex-invented,robin-invented',
      approvals: 2,
      mergeState: 'clean',
      mergeMethods: 'squash,rebase',
    });
    expect(draft?.metadata).toMatchObject({ approvedBy: '', approvals: 0, mergeState: 'dirty' });
  });

  it('records when each PR was opened, so the owner’s PRs can be listed oldest first', async () => {
    const [review, approved, draft] = await fetch(replying(fixture));

    expect([review, approved, draft].map((item) => item?.metadata.createdAt)).toEqual([
      '2026-11-28T14:00:00.000Z',
      '2026-12-02T10:30:00.000Z',
      '2026-11-20T16:00:00.000Z',
    ]);
  });

  it('counts an approval only while it is the reviewer’s latest opinion', async () => {
    const review = (state: string, login: string | null, submittedAt: string) => ({
      state,
      submittedAt,
      author: login ? { login } : null,
    });
    const [item] = await fetch(
      replying(
        authoredPr({
          latestOpinionatedReviews: {
            nodes: [
              review('CHANGES_REQUESTED', 'ana', '2026-12-06T10:00:00Z'),
              review('APPROVED', 'ana', '2026-12-06T09:00:00Z'),
              review('APPROVED', 'ben', '2026-12-06T09:00:00Z'),
              review('APPROVED', 'cy', '2026-12-06T09:00:00Z'),
              review('DISMISSED', 'cy', '2026-12-06T11:00:00Z'),
              review('APPROVED', 'dee', '2026-12-06T09:00:00Z'),
              review('COMMENTED', 'dee', '2026-12-06T12:00:00Z'),
              review('APPROVED', 'eve', '2026-12-06T12:00:00Z'),
              review('CHANGES_REQUESTED', 'eve', '2026-12-06T08:00:00Z'),
              review('APPROVED', null, '2026-12-06T09:00:00Z'),
              null,
            ],
          },
        }),
      ),
    );

    expect(item?.metadata).toMatchObject({ approvedBy: 'ben,dee,eve', approvals: 3 });
  });

  describe('ignored reviewers', () => {
    const approvedBy = (...logins: string[]) =>
      authoredPr({
        reviewDecision: 'APPROVED',
        latestOpinionatedReviews: {
          nodes: logins.map((login) => ({ state: 'APPROVED', submittedAt: '2026-12-06T09:00:00Z', author: { login } })),
        },
      });
    const fetchIgnoring = (stdout: string, ignoredReviewers: string[]) =>
      new GhSource({ exec: replying(stdout), ignoredReviewers: () => ignoredReviewers }).fetch(
        new AbortController().signal,
      );

    it('drops an ignored reviewer’s approval, and a PR only they approved is no longer approved', async () => {
      const [item] = await fetchIgnoring(approvedBy('wott-pr-approver'), ['wott-pr-approver']);

      expect(item?.metadata).toMatchObject({
        approvedBy: '',
        approvals: 0,
        ignoredApprovers: 'wott-pr-approver',
        reviewDecision: 'review-required',
      });
    });

    it('keeps a PR approved when someone else approved it too', async () => {
      const [item] = await fetchIgnoring(approvedBy('wott-pr-approver', 'jo-lee'), ['wott-pr-approver']);

      expect(item?.metadata).toMatchObject({
        approvedBy: 'jo-lee',
        approvals: 1,
        ignoredApprovers: 'wott-pr-approver',
        reviewDecision: 'approved',
      });
    });

    it('matches a login ignoring case and a [bot] suffix', async () => {
      const [item] = await fetchIgnoring(approvedBy('Wott-PR-Approver[bot]', 'release-bot'), [
        'wott-pr-approver',
        'Release-Bot[bot]',
      ]);

      expect(item?.metadata).toMatchObject({
        approvedBy: '',
        ignoredApprovers: 'Wott-PR-Approver[bot],release-bot',
        reviewDecision: 'review-required',
      });
    });

    it('leaves GitHub’s decision alone when no ignored reviewer approved', async () => {
      const [item] = await fetchIgnoring(approvedBy(), ['wott-pr-approver']);

      expect(item?.metadata).toMatchObject({ approvedBy: '', ignoredApprovers: '', reviewDecision: 'approved' });
    });
  });

  it('lowercases every merge state GitHub reports', async () => {
    const states = ['CLEAN', 'BLOCKED', 'BEHIND', 'DIRTY', 'UNSTABLE', 'HAS_HOOKS', 'DRAFT', 'UNKNOWN'];
    const mapped = await Promise.all(
      states.map(async (mergeStateStatus) => {
        const [item] = await fetch(replying(authoredPr({ mergeStateStatus })));
        return item?.metadata.mergeState;
      }),
    );

    expect(mapped).toEqual(['clean', 'blocked', 'behind', 'dirty', 'unstable', 'has_hooks', 'draft', 'unknown']);
  });

  it('lists the repo’s allowed merge methods in squash, merge, rebase order', async () => {
    const methods = async (squash: boolean, merge: boolean, rebase: boolean) => {
      const repository = {
        nameWithOwner: 'acme/web',
        squashMergeAllowed: squash,
        mergeCommitAllowed: merge,
        rebaseMergeAllowed: rebase,
      };
      const [item] = await fetch(replying(authoredPr({ repository })));
      return item?.metadata.mergeMethods;
    };

    expect(await methods(true, true, true)).toBe('squash,merge,rebase');
    expect(await methods(false, true, true)).toBe('merge,rebase');
    expect(await methods(true, false, false)).toBe('squash');
  });

  it('drops PRs that merged or closed since search indexed them', async () => {
    expect(await fetch(replying(authoredPr({ state: 'MERGED' })))).toEqual([]);
    expect(await fetch(replying(authoredPr({ state: 'CLOSED' })))).toEqual([]);
    expect(await fetch(replying(authoredPr({ state: 'OPEN' })))).toHaveLength(1);
  });

  it('asks gh for every search in one GraphQL call, without a shell', async () => {
    // A draft nobody approved has no comments to read, so the searches are the only call.
    const exec = vi.fn(
      replying(
        authoredPr({ isDraft: true, reviewDecision: 'REVIEW_REQUIRED', latestOpinionatedReviews: { nodes: [] } }),
      ),
    );
    const signal = new AbortController().signal;

    await new GhSource({ exec }).fetch(signal);

    expect(exec).toHaveBeenCalledOnce();
    const [file, args, options] = exec.mock.calls[0]!;
    expect(file).toBe('gh');
    expect(args.slice(0, 2)).toEqual(['api', 'graphql']);
    expect(args).toEqual(
      expect.arrayContaining([
        'reviewQuery=is:pr is:open user-review-requested:@me archived:false',
        'authoredQuery=is:pr is:open author:@me archived:false',
        'assignedQuery=is:issue is:open assignee:@me archived:false',
      ]),
    );
    expect(options?.signal).toBe(signal);
  });

  describe('unanswered comments', () => {
    const waiting = {
      author: { login: 'owner-invented' },
      comments: { nodes: [] },
      reviews: { nodes: [] },
      reviewThreads: {
        nodes: [
          {
            isResolved: false,
            comments: {
              nodes: [
                {
                  author: { login: 'wongbsn', __typename: 'User' },
                  createdAt: '2026-12-08T10:00:00Z',
                  reactions: { nodes: [] },
                },
              ],
            },
          },
        ],
      },
    };
    /** Answers the searches with `search`, and the comments query with `comments` (or fails it). */
    const routing =
      (search: string, comments: unknown | Error): Exec =>
      async (_file, args) => {
        if (!args.some((arg) => arg.startsWith('query=query {'))) return { stdout: search, stderr: '' };
        if (comments instanceof Error) throw comments;
        return { stdout: JSON.stringify(comments), stderr: '' };
      };

    it('reads who is waiting on the author in a second call, leaving out drafts and others’ unapproved PRs', async () => {
      const exec = vi.fn(routing(fixture, { data: { pr0: { pullRequest: waiting } } }));
      const items = await fetch(exec);

      expect(exec).toHaveBeenCalledTimes(2);
      const query = exec.mock.calls[1]![1].find((arg) => arg.startsWith('query='))!;
      expect(query).toContain('pr0: repository(owner: "acme", name: "web") { pullRequest(number: 88)');
      expect(query).not.toContain('pr1:');
      const approved = items.find((item) => item.externalId === 'acme/web#88')!;
      expect(approved.metadata).toMatchObject({ unanswered: 1, unansweredFrom: 'wongbsn' });
      const others = items.filter((item) => item.kind === 'github-pr' && item.externalId !== 'acme/web#88');
      for (const other of others) expect(other.metadata).toMatchObject({ unanswered: 0, unansweredFrom: '' });
    });

    it('reads the owner’s own PR out of draft before anyone approves it', async () => {
      const search = authoredPr({ reviewDecision: 'REVIEW_REQUIRED', latestOpinionatedReviews: { nodes: [] } });
      const exec = vi.fn(routing(search, { data: { pr0: { pullRequest: waiting } } }));
      const [item] = await fetch(exec);

      expect(exec).toHaveBeenCalledTimes(2);
      expect(item!.metadata).toMatchObject({
        reviewDecision: 'review-required',
        unanswered: 1,
        unansweredFrom: 'wongbsn',
      });
    });

    it('keeps the PRs, with nothing unanswered, when the comments call fails', async () => {
      const items = await fetch(routing(fixture, new ExecError('rate limited', 1, '')));
      expect(items.find((item) => item.externalId === 'acme/web#88')!.metadata).toMatchObject({
        reviewDecision: 'approved',
        unanswered: 0,
        unansweredFrom: '',
      });
    });
  });

  it('needs setup when gh is not installed', async () => {
    const result = fetch(failing(new ExecError('spawn gh ENOENT', 'ENOENT', '')));

    await expect(result).rejects.toBeInstanceOf(SourceNeedsSetupError);
    await expect(result).rejects.toThrow(/cli\.github\.com/);
  });

  it('needs setup when gh is logged out', async () => {
    const loggedOut = new ExecError('auth', 4, 'To get started with GitHub CLI, please run:  gh auth login');

    await expect(fetch(failing(loggedOut))).rejects.toBeInstanceOf(SourceNeedsSetupError);
  });

  it('fails as an ordinary error when GitHub answers with an unexpected shape', async () => {
    const result = fetch(replying('{"data":{"reviewRequested":{}}}'));

    await expect(result).rejects.toThrow();
    await expect(result).rejects.not.toBeInstanceOf(SourceNeedsSetupError);
  });

  it('passes other gh failures through', async () => {
    const result = fetch(failing(new ExecError('HTTP 502', 1, 'HTTP 502: Bad Gateway')));

    await expect(result).rejects.toThrow('HTTP 502');
    await expect(result).rejects.not.toBeInstanceOf(SourceNeedsSetupError);
  });
});

describe('GhSource.fetchOne', () => {
  const { data } = JSON.parse(fixture) as {
    data: Record<'reviewRequested' | 'authored' | 'assigned', { nodes: Record<string, unknown>[] }>;
  };
  const one = (node: Record<string, unknown> | null, viewer = 'owner-invented') =>
    JSON.stringify({ data: { viewer: { login: viewer }, repository: { issueOrPullRequest: node } } });
  const pr = (node: Record<string, unknown>, requested: string[] = [], patch: Record<string, unknown> = {}) => ({
    __typename: 'PullRequest',
    ...node,
    reviewRequests: { nodes: requested.map((login) => ({ requestedReviewer: { login } })) },
    ...patch,
  });
  const fetchOne = async (exec: Exec, kind: 'github-pr' | 'github-issue', externalId: string, role?: string) =>
    new GhSource({ exec }).fetchOne(
      {
        ...(await fetch(replying(fixture))).find((i) => i.externalId === externalId)!,
        kind,
        metadata: role ? { role } : {},
      },
      new AbortController().signal,
    );

  it('reads one PR again by its repo and number, keeping its role', async () => {
    const calls: string[][] = [];
    const exec: Exec = async (_cmd, args) => {
      calls.push([...args]);
      return { stdout: one(pr(data.authored.nodes[1]!, [], { title: 'Renamed' })), stderr: '' };
    };
    const item = await fetchOne(exec, 'github-pr', 'acme/web#91', 'author');

    expect(item).toMatchObject({ id: 'github-pr:acme/web#91', title: 'Renamed', metadata: { role: 'author' } });
    expect(calls[0]).toEqual(expect.arrayContaining(['owner=acme', 'name=web', 'number=91']));
  });

  it('is null once the PR is merged or closed, or the issue closed', async () => {
    const merged = one(pr(data.authored.nodes[1]!, [], { state: 'MERGED' }));
    expect(await fetchOne(replying(merged), 'github-pr', 'acme/web#91', 'author')).toBeNull();
    const closed = one({ __typename: 'Issue', ...data.assigned.nodes[0], state: 'CLOSED' });
    expect(await fetchOne(replying(closed), 'github-issue', 'acme/billing#7')).toBeNull();
    expect(await fetchOne(replying(one(null)), 'github-issue', 'acme/billing#7')).toBeNull();
  });

  it('keeps a review request only while GitHub still asks the owner by name', async () => {
    const node = data.reviewRequested.nodes[0]!;
    const asked = await fetchOne(
      replying(one(pr(node, ['Owner-Invented']))),
      'github-pr',
      'acme/billing#412',
      'review-requested',
    );
    expect(asked?.metadata).toMatchObject({ role: 'review-requested' });
    const reviewed = await fetchOne(
      replying(one(pr(node, ['someone-else']))),
      'github-pr',
      'acme/billing#412',
      'review-requested',
    );
    expect(reviewed).toBeNull();
  });

  it('reads an open issue again', async () => {
    const open = one({ __typename: 'Issue', ...data.assigned.nodes[0], state: 'OPEN', title: 'Still broken' });
    expect(await fetchOne(replying(open), 'github-issue', 'acme/billing#7')).toMatchObject({
      id: 'github-issue:acme/billing#7',
      title: 'Still broken',
    });
  });

  it('needs setup when gh is logged out', async () => {
    const loggedOut = new ExecError('auth', 4, 'gh auth login');
    await expect(fetchOne(failing(loggedOut), 'github-issue', 'acme/billing#7')).rejects.toBeInstanceOf(
      SourceNeedsSetupError,
    );
  });
});

describe('GhSource.lookup', () => {
  const { data } = JSON.parse(fixture) as {
    data: Record<'reviewRequested' | 'authored' | 'assigned', { nodes: Record<string, unknown>[] }>;
  };
  const one = (node: Record<string, unknown> | null, viewer = 'owner-invented') =>
    JSON.stringify({ data: { viewer: { login: viewer }, repository: { issueOrPullRequest: node } } });
  const pr = (node: Record<string, unknown>, patch: Record<string, unknown> = {}) => ({
    __typename: 'PullRequest',
    ...node,
    reviewRequests: { nodes: [] },
    ...patch,
  });
  const signal = new AbortController().signal;
  const lookup = (stdout: string, ref = { owner: 'acme', name: 'web', number: 91 }) =>
    new GhSource({ exec: replying(stdout) }).lookup(ref, signal);

  it("adds the owner's own PR as author, and anyone else's as a review, asked or not", async () => {
    const node = data.authored.nodes[1]!;
    const author = (node['author'] as { login: string }).login;
    expect((await lookup(one(pr(node), author.toUpperCase()))).metadata).toMatchObject({ role: 'author' });
    const theirs = await lookup(one(pr(node), 'someone-else'));
    expect(theirs).toMatchObject({ id: 'github-pr:acme/web#91', metadata: { role: 'review-requested' } });
  });

  it('refuses a merged or closed PR, an issue, and a PR GitHub does not show', async () => {
    await expect(lookup(one(pr(data.authored.nodes[1]!, { state: 'MERGED' })))).rejects.toThrow(
      'acme/web#91 is merged.',
    );
    await expect(lookup(one({ __typename: 'Issue', ...data.assigned.nodes[0], state: 'OPEN' }))).rejects.toThrow(
      'acme/web#91 is an issue, not a pull request.',
    );
    await expect(lookup(one(null))).rejects.toThrow('GitHub has no acme/web#91, or you cannot see it.');
  });

  it('needs setup when gh is logged out', async () => {
    const source = new GhSource({ exec: failing(new ExecError('auth', 4, 'gh auth login')) });
    await expect(source.lookup({ owner: 'acme', name: 'web', number: 91 }, signal)).rejects.toBeInstanceOf(
      SourceNeedsSetupError,
    );
  });
});

describe('excerpt', () => {
  it('returns the first prose paragraph, truncated', () => {
    expect(excerpt('## Why\n\n' + 'word '.repeat(100), 20)).toBe('word word word word…');
    expect(excerpt(null)).toBe('');
  });
});
