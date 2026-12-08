import { z } from 'zod';
import type { PullRequestReviewLookup, PullRequestReviewState } from '../../domain/ports';
import { execFileText, type Exec } from './exec';

const viewSchema = z.object({
  state: z.string(),
  reviews: z.array(z.object({ author: z.object({ login: z.string() }).nullable(), state: z.string() })),
  reviewRequests: z.array(z.object({ __typename: z.string().optional(), login: z.string().optional() })),
});

/** Review states that set a reviewer's opinion; a later comment leaves an approval standing. */
const OPINIONS = new Set(['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED']);

/**
 * Where a PR stands for the owner's review, with `gh pr view` and `gh api user` (never a shell). Any failure answers
 * null, so a Slack review request GitHub cannot speak for stays.
 */
export class GhReviewLookup implements PullRequestReviewLookup {
  private owner: Promise<string> | null = null;

  constructor(
    /** Reviewers whose approvals do not count, as Settings → GitHub names them. */
    private readonly ignoredReviewers: () => readonly string[],
    private readonly exec: Exec = execFileText,
  ) {}

  async reviewState(url: string, signal: AbortSignal): Promise<PullRequestReviewState | null> {
    try {
      const [owner, view] = await Promise.all([
        this.ownerLogin(signal),
        this.exec('gh', ['pr', 'view', url, '--json', 'state,reviews,reviewRequests'], { signal }),
      ]);
      const pr = viewSchema.parse(JSON.parse(view.stdout));
      const ignored = new Set(this.ignoredReviewers().map((login) => login.toLowerCase()));
      const latest = new Map<string, string>();
      for (const review of pr.reviews) {
        if (review.author && OPINIONS.has(review.state)) latest.set(review.author.login.toLowerCase(), review.state);
      }
      const me = owner.toLowerCase();
      return {
        open: pr.state === 'OPEN',
        approved: [...latest].some(([login, state]) => state === 'APPROVED' && !ignored.has(login) && login !== me),
        reviewedByOwner: pr.reviews.some((review) => review.author?.login.toLowerCase() === me),
        ownerRequested: pr.reviewRequests.some(
          (request) => request.__typename !== 'Team' && request.login?.toLowerCase() === me,
        ),
      };
    } catch {
      return null;
    }
  }

  /** The owner's GitHub login, read once; a failed read is tried again next time. */
  private ownerLogin(signal: AbortSignal): Promise<string> {
    this.owner ??= this.exec('gh', ['api', 'user', '--jq', '.login'], { signal }).then(({ stdout }) => {
      const login = stdout.trim();
      if (login === '') throw new Error('gh api user printed no login');
      return login;
    });
    this.owner.catch(() => (this.owner = null));
    return this.owner;
  }
}
