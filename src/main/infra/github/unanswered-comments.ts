// Comments on an approved PR still waiting on its author: an unresolved review thread, a review with something to
// say, or a conversation comment, from a person (no bots, no ignored reviewers) the author has neither reacted to nor
// answered.

import { z } from 'zod';

/** The last comments the check reads per PR; older ones are long settled. */
const LAST = 50;

const author = z.object({ login: z.string(), __typename: z.string().optional() }).nullable();
const reactions = z.object({
  nodes: z.array(z.object({ user: z.object({ login: z.string() }).nullable() }).nullable()),
});
const comment = z.object({ author, createdAt: z.iso.datetime(), reactions });

const prComments = z.object({
  author: z.object({ login: z.string() }).nullable(),
  comments: z.object({ nodes: z.array(comment.nullable()) }),
  reviews: z.object({
    nodes: z.array(
      z.object({ author, bodyText: z.string(), submittedAt: z.iso.datetime().nullable(), reactions }).nullable(),
    ),
  }),
  reviewThreads: z.object({
    nodes: z.array(
      z.object({ isResolved: z.boolean(), comments: z.object({ nodes: z.array(comment.nullable()) }) }).nullable(),
    ),
  }),
});

export type PrComments = z.infer<typeof prComments>;
type Author = z.infer<typeof author>;
type Reactions = z.infer<typeof reactions>;

const COMMENT_FIELDS = 'author { login __typename } createdAt reactions(first: 50) { nodes { user { login } } }';
const FRAGMENT = `
fragment comments on PullRequest {
  author { login }
  comments(last: ${LAST}) { nodes { ${COMMENT_FIELDS} } }
  reviews(last: ${LAST}) { nodes { author { login __typename } bodyText submittedAt reactions(first: 50) { nodes { user { login } } } } }
  reviewThreads(last: ${LAST}) { nodes { isResolved comments(last: 1) { nodes { ${COMMENT_FIELDS} } } } }
}`;

/** One query for every PR, aliased `pr0`, `pr1`… in order. */
export function commentsQuery(prs: readonly { repo: string; number: number }[]): string {
  const fields = prs.map(({ repo, number }, index) => {
    const [owner, name] = repo.split('/');
    return `  pr${index}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { pullRequest(number: ${number}) { ...comments } }`;
  });
  return `query {\n${fields.join('\n')}\n}${FRAGMENT}`;
}

/** Each PR's comments, in the order asked; null where GitHub had no such PR. */
export function parseComments(stdout: string, count: number): (PrComments | null)[] {
  const answer = z
    .object({ data: z.record(z.string(), z.object({ pullRequest: prComments.nullable() }).nullable()) })
    .parse(JSON.parse(stdout));
  return Array.from({ length: count }, (_, index) => answer.data[`pr${index}`]?.pullRequest ?? null);
}

/** `wott-pr-approver`, `Wott-PR-Approver` and `wott-pr-approver[bot]` name the same login. */
export const loginKey = (login: string): string => login.toLowerCase().replace(/\[bot\]$/, '');

/** A review body that only approves says nothing to answer. */
const JUST_APPROVAL =
  /^(lgtm|looks good( to me)?|ship it|approved?|nice|great( work)?|[👍🚀🎉✅]|:\+1:|:shipit:|[\s!.])*$/iu;

/**
 * Who is waiting on the PR's author, once per unanswered comment: so the length counts them. An author's reaction
 * answers a comment; so does a later conversation comment from them, except on a review thread, which waits until
 * it is resolved or the author has the last word.
 */
export function unansweredFrom(pr: PrComments, ignored: ReadonlySet<string>): string[] {
  const owner = pr.author ? loginKey(pr.author.login) : null;
  const isOwner = (login: string) => loginKey(login) === owner;
  const asks = (who: Author): who is NonNullable<Author> =>
    who !== null && who.__typename !== 'Bot' && !isOwner(who.login) && !ignored.has(loginKey(who.login));
  const ownerReacted = (r: Reactions) => r.nodes.some((node) => node?.user && isOwner(node.user.login));
  const lastOwnerComment = Math.max(
    0,
    ...pr.comments.nodes.flatMap((c) => (c?.author && isOwner(c.author.login) ? [Date.parse(c.createdAt)] : [])),
  );
  const answeredLater = (at: string | null) => at !== null && lastOwnerComment > Date.parse(at);

  const threads = pr.reviewThreads.nodes.flatMap((thread) => {
    const last = thread?.comments.nodes.at(-1);
    if (!thread || thread.isResolved || !last || !asks(last.author) || ownerReacted(last.reactions)) return [];
    return [last.author.login];
  });
  const reviews = pr.reviews.nodes.flatMap((review) => {
    if (!review || !asks(review.author) || JUST_APPROVAL.test(review.bodyText.trim())) return [];
    if (ownerReacted(review.reactions) || answeredLater(review.submittedAt)) return [];
    return [review.author.login];
  });
  const comments = pr.comments.nodes.flatMap((c) => {
    if (!c || !asks(c.author) || ownerReacted(c.reactions) || answeredLater(c.createdAt)) return [];
    return [c.author.login];
  });
  return [...threads, ...reviews, ...comments];
}
