import { describe, expect, it } from 'vitest';
import { DEFAULT_STATUS_TRANSLATIONS } from '@shared/statuses';
import type { JiraMetadata } from '../../domain/metadata';
import { jiraItem } from '../claude/claude-jira-source';
import type { ApiIssue } from './jira-api-reader';
import { apiItem, keepsRow } from './jira-rows';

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
