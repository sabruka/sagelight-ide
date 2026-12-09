import { describe, expect, it } from 'vitest';
import { DEFAULT_STATUS_TRANSLATIONS } from '@shared/statuses';
import type { JiraMetadata } from '../../domain/metadata';
import { itemId, type IntakeItem } from '@shared/domain';
import { jiraItem } from '../claude/claude-jira-source';
import { JiraRejected, JiraUnavailable } from './jira-api';
import { JiraFallbacks } from './jira-fallbacks';
import type { ApiIssue } from './jira-api-reader';
import { apiItem, JiraRows, keepsRow } from './jira-rows';

const base: ApiIssue = {
  key: 'GG-1',
  siteUrl: 'https://acme.atlassian.net',
  title: 'Fix it',
  status: 'In Progress',
  statusCategory: 'in-progress',
  priority: 'High',
  due: '2026-12-20',
  updated: '2026-12-05T10:00:00Z',
  assignee: null,
  heldByOwner: false,
  activeSprint: 'GG 42',
  flagged: false,
  merged: false,
  excerpt: 'From the description',
};
const owner = { assignee: { accountId: 'me', displayName: 'Me' }, heldByOwner: true };
const other = { assignee: { accountId: 'x', displayName: 'Ana' }, heldByOwner: false };
const meta = (item: ReturnType<typeof apiItem>) => item.metadata as JiraMetadata;
const row = { ready: false, summary: null };

describe('apiItem', () => {
  it('unassigned only for a ready row still unassigned', () => {
    expect(meta(apiItem(base, { ready: true, summary: null })).assignment).toBe('unassigned');
    expect(meta(apiItem({ ...base, ...owner }, { ready: true, summary: null })).assignment).toBe('assigned');
    expect(meta(apiItem(base, row)).assignment).toBe('assigned');
  });

  it('sprint only when the owner holds it or it is ready', () => {
    expect(meta(apiItem({ ...base, ...other }, row)).sprint).toBeNull();
    expect(meta(apiItem({ ...base, ...owner }, row)).sprint).toBe('GG 42');
    expect(meta(apiItem(base, { ready: true, summary: null })).sprint).toBe('GG 42');
    expect(meta(apiItem({ ...base, ...owner, activeSprint: null }, row)).sprint).toBeNull();
    expect(meta(apiItem({ ...base, ...other }, { ready: true, summary: null })).sprint).toBeNull();
  });

  it('assignedTo names someone else, null for the owner and for nobody', () => {
    expect(meta(apiItem({ ...base, ...other }, row)).assignedTo).toBe('Ana');
    expect(meta(apiItem({ ...base, ...owner }, row)).assignedTo).toBeNull();
    expect(meta(apiItem(base, row)).assignedTo).toBeNull();
  });

  it("keeps the row's summary; the excerpt only when the row has none, '' when neither", () => {
    expect(apiItem(base, { ready: false, summary: 'Claude wrote this' }).summary).toBe('Claude wrote this');
    expect(apiItem(base, row).summary).toBe('From the description');
    expect(apiItem(base, { ready: false, summary: '' }).summary).toBe('From the description');
    expect(apiItem({ ...base, excerpt: null }, row).summary).toBe('');
  });

  it('builds the same item jiraItem does for the same fields', () => {
    const issue = { ...base, ...owner, flagged: true, merged: true };
    const expected = jiraItem(
      {
        key: 'GG-1',
        siteUrl: base.siteUrl,
        title: 'Fix it',
        summary: 'Summary',
        status: 'In Progress',
        statusCategory: 'in-progress',
        priority: 'High',
        sprint: null,
        due: '2026-12-20',
        updated: base.updated,
        assignment: 'assigned',
      },
      'GG 42',
      { flagged: true, merged: true },
    );
    const item = apiItem(issue, { ready: false, summary: 'Summary' });
    expect(item.fingerprint).toBe(expected.fingerprint);
    expect(item.url).toBe(expected.url);
    expect(item).toEqual(expected);
  });
});

describe('keepsRow', () => {
  const settledIssue: Partial<ApiIssue> = { status: 'Done', statusCategory: 'done', ...owner };
  const cases: [string, Partial<ApiIssue>, { added: boolean; worked: boolean }, boolean][] = [
    ['settled and worked on', settledIssue, { added: false, worked: true }, false],
    ['settled and added', settledIssue, { added: true, worked: false }, true],
    ['Icebox and not added', { status: 'Icebox', ...owner }, { added: false, worked: false }, false],
    ['someone else holds it, not added or worked on', other, { added: false, worked: false }, false],
    ['someone else holds it and worked on', other, { added: false, worked: true }, true],
    ['someone else holds it and added', other, { added: true, worked: false }, true],
    ['the owner holds it', owner, { added: false, worked: false }, true],
    ['unassigned', {}, { added: false, worked: false }, true],
  ];
  it.each(cases)('%s', (_name, over, context, expected) => {
    expect(keepsRow({ ...base, ...over }, context, DEFAULT_STATUS_TRANSLATIONS)).toBe(expected);
  });
});

describe('JiraRows.refresh', () => {
  const signal = new AbortController().signal;
  const rowOf = (key: string, over: Partial<IntakeItem> = {}, meta: Record<string, unknown> = {}): IntakeItem => {
    const built = jiraItem(rowBase(key), null);
    return { ...built, ...over, metadata: { ...built.metadata, ...meta } } as IntakeItem;
  };
  const rowBase = (key: string) => ({
    key,
    siteUrl: 'https://acme.atlassian.net',
    title: 'Old title',
    summary: 'Claude wrote this',
    status: 'To Do',
    statusCategory: 'to-do' as const,
    priority: null,
    sprint: null,
    due: null,
    updated: base.updated,
    assignment: 'assigned' as const,
  });

  const make = (
    issues: Record<string, ApiIssue>,
    opts: { added?: string[]; worked?: string[]; error?: Error; failures?: string[] } = {},
  ) => {
    const log: string[] = [];
    const reads: string[][] = [];
    const fallbacks = new JiraFallbacks((line) => log.push(line));
    let succeeded = 0;
    const originalSucceeded = fallbacks.succeeded.bind(fallbacks);
    fallbacks.succeeded = () => {
      succeeded += 1;
      originalSucceeded();
    };
    const rows = new JiraRows({
      api: { configured: () => true, handles: (url: string) => url.startsWith('https://acme.atlassian.net/') } as never,
      reader: {
        read: async (keys: readonly string[]) => {
          reads.push([...keys]);
          if (opts.error) throw opts.error;
          return new Map(Object.entries(issues).filter(([key]) => keys.includes(key)));
        },
      } as never,
      fallbacks,
      translations: () => DEFAULT_STATUS_TRANSLATIONS,
      addedKeys: () => opts.added ?? [],
      workedKeys: () => opts.worked ?? [],
      log: (line) => opts.failures?.push(line),
    });
    return { rows, log, reads, fallbacks, succeeded: () => succeeded };
  };

  it('reads only the rows it handles', async () => {
    const { rows, reads } = make({ 'GG-1': { ...base, ...owner } });
    const elsewhere = rowOf('GG-2', { url: 'https://other.atlassian.net/browse/GG-2' });
    const result = await rows.refresh([rowOf('GG-1'), elsewhere], signal);
    expect([...result.keys()]).toEqual([itemId('jira', 'GG-1')]);
    expect(reads).toEqual([['GG-1']]);
  });

  it('null for a key Jira did not return', async () => {
    const { rows } = make({});
    const result = await rows.refresh([rowOf('GG-1')], signal);
    expect(result.get(itemId('jira', 'GG-1'))).toBeNull();
  });

  it('null for a moved ticket whose key differs', async () => {
    const { rows } = make({ 'GG-1': { ...base, ...owner, key: 'NEW-9' } });
    const result = await rows.refresh([rowOf('GG-1')], signal);
    expect(result.get(itemId('jira', 'GG-1'))).toBeNull();
  });

  it("uses the row's assignment as ready and its summary", async () => {
    const { rows } = make({ 'GG-1': base });
    const result = await rows.refresh([rowOf('GG-1', {}, { assignment: 'unassigned' })], signal);
    const item = result.get(itemId('jira', 'GG-1'))!;
    expect(item.id).toBe(itemId('jira', 'GG-1'));
    expect((item.metadata as JiraMetadata).assignment).toBe('unassigned');
    expect(item.summary).toBe('Claude wrote this');
    const assigned = await rows.refresh([rowOf('GG-1')], signal);
    expect((assigned.get(itemId('jira', 'GG-1'))!.metadata as JiraMetadata).assignment).toBe('assigned');
  });

  it('applies keepsRow with added and worked keys', async () => {
    const done = { ...base, status: 'Done', statusCategory: 'done' as const, ...owner };
    const issues = { 'GG-1': done, 'GG-2': { ...done, key: 'GG-2' }, 'GG-3': { ...done, key: 'GG-3' } };
    const { rows } = make(issues, { added: ['GG-2'], worked: ['GG-3'] });
    const result = await rows.refresh([rowOf('GG-1'), rowOf('GG-2'), rowOf('GG-3')], signal);
    expect(result.get(itemId('jira', 'GG-1'))).toBeNull();
    expect(result.get(itemId('jira', 'GG-2'))).not.toBeNull();
    expect(result.get(itemId('jira', 'GG-3'))).toBeNull();
  });

  it('records JiraUnavailable in fallbacks and rethrows it', async () => {
    const error = new JiraUnavailable('Jira is down');
    const { rows, log, fallbacks } = make({}, { error });
    await expect(rows.refresh([rowOf('GG-1')], signal)).rejects.toBe(error);
    expect(log).toEqual(['[jira] API unavailable, used Claude: Jira is down']);
    expect(fallbacks.notice()).toContain('Jira is down');
  });

  it('logs another failure once per session and rethrows it', async () => {
    const error = new JiraRejected('Bad JQL', 400);
    const failures: string[] = [];
    const { rows, log } = make({}, { error, failures });
    await expect(rows.refresh([rowOf('GG-1')], signal)).rejects.toBe(error);
    await expect(rows.refresh([rowOf('GG-1')], signal)).rejects.toBe(error);
    expect(failures).toEqual(['[jira] refresh failed: Bad JQL']);
    expect(log).toEqual([]);
  });

  it('does not log a caller abort', async () => {
    const controller = new AbortController();
    controller.abort(new Error('quit'));
    const failures: string[] = [];
    const { rows } = make({}, { error: new Error('quit'), failures });
    await expect(rows.refresh([rowOf('GG-1')], controller.signal)).rejects.toThrow('quit');
    expect(failures).toEqual([]);
  });

  it('calls succeeded() after a read', async () => {
    const { rows, fallbacks, succeeded } = make({ 'GG-1': { ...base, ...owner } });
    fallbacks.record('earlier');
    await rows.refresh([rowOf('GG-1')], signal);
    expect(succeeded()).toBe(1);
    expect(fallbacks.notice()).toBeNull();
  });

  it('handles by kind, key shape and site', () => {
    const { rows } = make({});
    expect(rows.handles(rowOf('GG-1'))).toBe(true);
    expect(rows.handles(rowOf('GG-1', { url: 'https://other.atlassian.net/browse/GG-1' }))).toBe(false);
    expect(rows.handles({ ...rowOf('GG-1'), kind: 'slack' } as IntakeItem)).toBe(false);
    expect(rows.onSite('https://acme.atlassian.net/browse/X-1')).toBe(true);
    expect(rows.available()).toBe(true);
  });
});
