import { describe, expect, it, vi } from 'vitest';
import { ExecError, type Exec } from './exec';
import { GhReviewLookup } from './gh-review-lookup';

const URL = 'https://github.com/acme/web/pull/88';
const OWNER = 'owner-invented';
const signal = new AbortController().signal;

const review = (author: string, state: string) => ({ author: { login: author }, state });
const pr = (fields: object = {}) => JSON.stringify({ state: 'OPEN', reviews: [], reviewRequests: [], ...fields });

/** gh answering `api user` with the owner, and `pr view` with `view`. */
function gh(view: string | Error) {
  const exec = vi.fn<Exec>(async (_file, args) => {
    if (args[0] === 'api') return { stdout: `${OWNER}\n`, stderr: '' };
    if (view instanceof Error) throw view;
    return { stdout: view, stderr: '' };
  });
  return { exec, lookup: new GhReviewLookup(() => ['bot-approver'], exec) };
}

describe('GhReviewLookup', () => {
  it('reads the PR with gh pr view <url> --json, and the owner once with gh api user, without a shell', async () => {
    const { exec, lookup } = gh(pr());

    await lookup.reviewState(URL, signal);
    await lookup.reviewState(URL, signal);

    expect(exec.mock.calls.map(([file, args]) => [file, ...args])).toEqual([
      ['gh', 'api', 'user', '--jq', '.login'],
      ['gh', 'pr', 'view', URL, '--json', 'state,reviews,reviewRequests'],
      ['gh', 'pr', 'view', URL, '--json', 'state,reviews,reviewRequests'],
    ]);
    expect(exec.mock.calls[1]?.[2]?.signal).toBe(signal);
  });

  it('says an open PR nobody reviewed is waiting', async () => {
    expect(await gh(pr()).lookup.reviewState(URL, signal)).toEqual({
      open: true,
      approved: false,
      reviewedByOwner: false,
      ownerRequested: false,
    });
  });

  it('says a merged or closed PR is not open', async () => {
    expect(await gh(pr({ state: 'MERGED' })).lookup.reviewState(URL, signal)).toMatchObject({ open: false });
    expect(await gh(pr({ state: 'CLOSED' })).lookup.reviewState(URL, signal)).toMatchObject({ open: false });
  });

  it('counts a person’s latest approval, but not one from a reviewer the owner ignores, nor one later dismissed', async () => {
    const approved = async (...reviews: object[]) =>
      (await gh(pr({ reviews })).lookup.reviewState(URL, signal))?.approved;

    expect(await approved(review('ana', 'APPROVED'), review('ana', 'COMMENTED'))).toBe(true);
    expect(await approved(review('bot-approver', 'APPROVED'))).toBe(false);
    expect(await approved(review('ana', 'APPROVED'), review('ana', 'DISMISSED'))).toBe(false);
    expect(await approved(review('ana', 'CHANGES_REQUESTED'))).toBe(false);
  });

  it('knows when the owner reviewed, in any way, and when GitHub asks the owner by name', async () => {
    const state = await gh(
      pr({
        reviews: [review(OWNER, 'COMMENTED')],
        reviewRequests: [
          { __typename: 'User', login: OWNER },
          { __typename: 'Team', name: 'web', slug: 'acme/web' },
        ],
      }),
    ).lookup.reviewState(URL, signal);

    expect(state).toMatchObject({ reviewedByOwner: true, ownerRequested: true });
  });

  it('does not count a team review request as asking the owner', async () => {
    const state = await gh(
      pr({ reviewRequests: [{ __typename: 'Team', name: 'web', slug: 'acme/web' }] }),
    ).lookup.reviewState(URL, signal);

    expect(state).toMatchObject({ ownerRequested: false });
  });

  it('answers null when gh fails or prints something else, so the message stays', async () => {
    expect(await gh(new ExecError('no access', 1, 'GraphQL: Could not resolve')).lookup.reviewState(URL, signal)).toBe(
      null,
    );
    expect(await gh('not json').lookup.reviewState(URL, signal)).toBe(null);
  });
});
