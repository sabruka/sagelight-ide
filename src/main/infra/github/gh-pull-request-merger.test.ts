import { describe, expect, it, vi } from 'vitest';
import type { InboxItem } from '@shared/domain';
import { makeItem } from '../../domain/testing/items';
import { ExecError, type Exec } from './exec';
import { GhPullRequestMerger } from './gh-pull-request-merger';

const URL = 'https://github.com/acme/web/pull/88';
const pr = (mergeMethods: string): InboxItem =>
  makeItem('github-pr', 'acme/web#88', { url: URL, workspaceKey: 'acme/web', metadata: { mergeMethods } });

function merger(exec: Exec = async () => ({ stdout: '', stderr: '' })) {
  const spy = vi.fn(exec);
  return { spy, merger: new GhPullRequestMerger(spy) };
}

describe('GhPullRequestMerger', () => {
  it('runs gh pr merge <url> --<method>, without a shell, for each method the repo allows', async () => {
    const { spy, merger: subject } = merger();
    const signal = new AbortController().signal;

    await subject.merge(pr('squash,merge,rebase'), 'squash', signal);
    await subject.merge(pr('squash,merge,rebase'), 'merge', signal);
    await subject.merge(pr('squash,merge,rebase'), 'rebase', signal);

    expect(spy.mock.calls.map(([file, args]) => [file, ...args])).toEqual([
      ['gh', 'pr', 'merge', URL, '--squash'],
      ['gh', 'pr', 'merge', URL, '--merge'],
      ['gh', 'pr', 'merge', URL, '--rebase'],
    ]);
    expect(spy.mock.calls[0]?.[2]?.signal).toBe(signal);
  });

  it('refuses a method the repo does not allow, without asking GitHub', async () => {
    const { spy, merger: subject } = merger();

    await expect(subject.merge(pr('squash,rebase'), 'merge', new AbortController().signal)).rejects.toThrow(
      'acme/web does not allow --merge.',
    );
    await expect(subject.merge(pr(''), 'squash', new AbortController().signal)).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuses an item that is not a pull request, without asking GitHub', async () => {
    const { spy, merger: subject } = merger();
    const issue = makeItem('github-issue', 'acme/web#7', { metadata: { mergeMethods: 'squash' } });

    await expect(subject.merge(issue, 'squash', new AbortController().signal)).rejects.toThrow(
      'acme/web#7 is not a pull request',
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it('rejects with gh’s stderr when GitHub refuses the merge', async () => {
    const stderr = 'X Pull request acme/web#88 is not mergeable: the base branch policy prohibits the merge.';
    const { merger: subject } = merger(async () => {
      throw new ExecError(stderr, 1, stderr);
    });

    await expect(subject.merge(pr('squash'), 'squash', new AbortController().signal)).rejects.toThrow(stderr);
  });
});
