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
const fetch = (exec: Exec) => new GhSource(exec).fetch(new AbortController().signal);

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

  it('asks gh for everything in one GraphQL call, without a shell', async () => {
    const exec = vi.fn(replying(fixture));
    const signal = new AbortController().signal;

    await new GhSource(exec).fetch(signal);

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

describe('excerpt', () => {
  it('returns the first prose paragraph, truncated', () => {
    expect(excerpt('## Why\n\n' + 'word '.repeat(100), 20)).toBe('word word word word…');
    expect(excerpt(null)).toBe('');
  });
});
