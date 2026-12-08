import { describe, expect, it, vi } from 'vitest';
import { closablePullRequest, mergeablePullRequest, readyablePullRequest } from '../../domain/pull-requests';
import { makeItem } from '../../domain/testing/items';
import { ExecError, type Exec } from './exec';
import { GhPullRequestActions } from './gh-pull-request-actions';

const URL = 'https://github.com/acme/web/pull/88';
const item = makeItem('github-pr', 'acme/web#88', {
  url: URL,
  workspaceKey: 'acme/web',
  metadata: { role: 'author', mergeMethods: 'squash,merge,rebase' },
});

function actions(exec: Exec = async () => ({ stdout: '', stderr: '' })) {
  const spy = vi.fn(exec);
  return { spy, subject: new GhPullRequestActions(spy) };
}

const argv = (spy: ReturnType<typeof actions>['spy']) => spy.mock.calls.map(([file, args]) => [file, ...args]);

describe('GhPullRequestActions', () => {
  it('runs gh pr merge <url> --<method>, without a shell', async () => {
    const { spy, subject } = actions();
    const signal = new AbortController().signal;

    await subject.merge(mergeablePullRequest(item, 'squash'), 'squash', signal);
    await subject.merge(mergeablePullRequest(item, 'merge'), 'merge', signal);
    await subject.merge(mergeablePullRequest(item, 'rebase'), 'rebase', signal);

    expect(argv(spy)).toEqual([
      ['gh', 'pr', 'merge', URL, '--squash'],
      ['gh', 'pr', 'merge', URL, '--merge'],
      ['gh', 'pr', 'merge', URL, '--rebase'],
    ]);
    expect(spy.mock.calls[0]?.[2]?.signal).toBe(signal);
  });

  it('runs gh pr ready <url>', async () => {
    const { spy, subject } = actions();
    const signal = new AbortController().signal;

    await subject.markReady(readyablePullRequest({ ...item, metadata: { role: 'author', draft: true } }), signal);

    expect(argv(spy)).toEqual([['gh', 'pr', 'ready', URL]]);
    expect(spy.mock.calls[0]?.[2]?.signal).toBe(signal);
  });

  it('runs gh pr close <url> with no comment and no branch deletion', async () => {
    const { spy, subject } = actions();
    const signal = new AbortController().signal;

    await subject.close(closablePullRequest(item), signal);

    expect(argv(spy)).toEqual([['gh', 'pr', 'close', URL]]);
    expect(spy.mock.calls[0]?.[2]?.signal).toBe(signal);
  });

  it('closes with the owner’s comment, passed as one argument', async () => {
    const { spy, subject } = actions();
    const comment = 'Superseded by acme/web#95; "see there".';

    await subject.close(closablePullRequest(item), new AbortController().signal, comment);

    expect(argv(spy)).toEqual([['gh', 'pr', 'close', URL, '--comment', comment]]);
  });

  it('rejects with gh’s stderr when GitHub refuses', async () => {
    const stderr = 'X Pull request acme/web#88 is not mergeable: the base branch policy prohibits the merge.';
    const { subject } = actions(async () => {
      throw new ExecError(stderr, 1, stderr);
    });
    const signal = new AbortController().signal;

    await expect(subject.merge(mergeablePullRequest(item, 'squash'), 'squash', signal)).rejects.toThrow(stderr);
    await expect(subject.close(closablePullRequest(item), signal)).rejects.toThrow(stderr);
  });
});
