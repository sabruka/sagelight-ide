import { describe, expect, it } from 'vitest';
import { commentsQuery, parseComments, unansweredFrom, type PrComments } from './unanswered-comments';

const AUTHOR = 'owner-invented';
const person = (login: string) => ({ login });
/** GitHub writes a bot's login without `[bot]` in GraphQL. */
const bot = person;
const reacted = (...logins: string[]) => ({ nodes: logins.map((login) => ({ user: { login } })) });

const comment = (author: ReturnType<typeof person>, createdAt: string, ...reactors: string[]) => ({
  author,
  createdAt,
  reactions: reacted(...reactors),
});
const review = (author: ReturnType<typeof person>, bodyText: string, submittedAt: string, ...reactors: string[]) => ({
  author,
  bodyText,
  submittedAt,
  reactions: reacted(...reactors),
});
const thread = (isResolved: boolean, last: ReturnType<typeof comment>) => ({ isResolved, comments: { nodes: [last] } });

function pr(parts: Partial<Omit<PrComments, 'author'>>): PrComments {
  return {
    author: { login: AUTHOR },
    comments: { nodes: [] },
    reviews: { nodes: [] },
    reviewThreads: { nodes: [] },
    ...parts,
  };
}

describe('unansweredFrom', () => {
  const none = new Set<string>();

  it('names whoever left an unresolved thread the author has not reacted to', () => {
    const open = pr({
      reviewThreads: {
        nodes: [
          thread(false, comment(person('wongbsn'), '2026-12-08T10:00:00Z')),
          thread(false, comment(person('jo-lee'), '2026-12-08T10:00:00Z', AUTHOR)),
          thread(true, comment(person('priya-s'), '2026-12-08T10:00:00Z')),
          thread(false, comment(person(AUTHOR), '2026-12-08T11:00:00Z')),
        ],
      },
    });
    expect(unansweredFrom(open, none)).toEqual(['wongbsn']);
  });

  it('names a review with something to say, unless the author reacted or commented after it', () => {
    const reviewed = pr({
      reviews: {
        nodes: [
          review(person('emmafattori14'), 'LGTM! One very small nit: a clearer name.', '2026-12-08T10:00:00Z'),
          review(person('jo-lee'), 'Please add a test.', '2026-12-08T10:00:00Z', AUTHOR),
          review(person('priya-s'), 'Can this be cached?', '2026-12-08T09:00:00Z'),
          review(person('dana-o'), 'LGTM 👍', '2026-12-08T10:00:00Z'),
          review(person('mira-k'), '', '2026-12-08T10:00:00Z'),
        ],
      },
      comments: { nodes: [comment(person(AUTHOR), '2026-12-08T09:30:00Z')] },
    });
    expect(unansweredFrom(reviewed, none)).toEqual(['emmafattori14']);
  });

  it('names a conversation comment the author has neither reacted to nor answered after', () => {
    const talked = pr({
      comments: {
        nodes: [
          comment(person('alex-invented'), '2026-12-08T08:00:00Z'),
          comment(person('robin-invented'), '2026-12-08T09:00:00Z', AUTHOR),
          comment(person('sam-invented'), '2026-12-08T12:00:00Z'),
          comment(person(AUTHOR), '2026-12-08T10:00:00Z'),
        ],
      },
    });
    expect(unansweredFrom(talked, none)).toEqual(['sam-invented']);
  });

  it('counts bots as it counts people: an unresolved thread, a review and a comment, each until answered', () => {
    const coderabbit = bot('coderabbitai');
    const reviewed = pr({
      reviewThreads: {
        nodes: [
          thread(false, comment(coderabbit, '2026-12-08T10:00:00Z')),
          thread(true, comment(coderabbit, '2026-12-08T10:01:00Z')),
          thread(false, comment(coderabbit, '2026-12-08T10:02:00Z', AUTHOR)),
        ],
      },
      reviews: {
        nodes: [
          review(bot('copilot-pull-request-reviewer'), 'Consider a guard for an empty list.', '2026-12-08T10:00:00Z'),
          review(coderabbit, 'Actionable comments posted: 2', '2026-12-08T08:00:00Z'),
        ],
      },
      comments: {
        nodes: [
          comment(bot('github-actions'), '2026-12-08T10:30:00Z'),
          comment(bot('sonarcloud'), '2026-12-08T10:00:00Z', AUTHOR),
          comment(bot('codecov'), '2026-12-08T08:30:00Z'),
          comment(person(AUTHOR), '2026-12-08T09:00:00Z'),
        ],
      },
    });
    expect(unansweredFrom(reviewed, none)).toEqual(['coderabbitai', 'copilot-pull-request-reviewer', 'github-actions']);
  });

  it('leaves out ignored reviewers (any case, [bot] or not), and a reaction from someone else answers nothing', () => {
    const noisy = pr({
      comments: {
        nodes: [
          comment(bot('wott-pr-approver'), '2026-12-08T10:00:00Z'),
          comment(person('Wott-PR-Approver[bot]'), '2026-12-08T10:00:00Z'),
          comment(person('alex-invented'), '2026-12-08T10:00:00Z', 'robin-invented'),
        ],
      },
      reviewThreads: { nodes: [thread(false, comment(bot('wott-pr-approver'), '2026-12-08T10:00:00Z'))] },
    });
    expect(unansweredFrom(noisy, new Set(['wott-pr-approver']))).toEqual(['alex-invented']);
  });

  it('lists a person once per unanswered comment, so the length counts them', () => {
    const twice = pr({
      reviewThreads: {
        nodes: [
          thread(false, comment(person('wongbsn'), '2026-12-08T10:00:00Z')),
          thread(false, comment(person('wongbsn'), '2026-12-08T10:05:00Z')),
        ],
      },
    });
    expect(unansweredFrom(twice, none)).toEqual(['wongbsn', 'wongbsn']);
  });
});

describe('commentsQuery and parseComments', () => {
  it('asks for every PR in one query, by repo and number, and reads the answers back by position', () => {
    const query = commentsQuery([
      { repo: 'acme/web', number: 88 },
      { repo: 'acme/api', number: 5 },
    ]);
    expect(query).toContain('pr0: repository(owner: "acme", name: "web") { pullRequest(number: 88)');
    expect(query).toContain('pr1: repository(owner: "acme", name: "api") { pullRequest(number: 5)');

    const answer = { data: { pr0: { pullRequest: pr({}) }, pr1: { pullRequest: null } } };
    expect(parseComments(JSON.stringify(answer), 2)).toEqual([pr({}), null]);
  });
});
