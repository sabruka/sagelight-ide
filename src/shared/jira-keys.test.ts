import { describe, expect, it } from 'vitest';
import { itemId, type IntakeItem, type IsoDate, type ItemKind } from './domain';
import { jiraKeysOf, projectsOf } from './jira-keys';

const item = (kind: ItemKind, externalId: string, title = '', branch?: string): IntakeItem => ({
  id: itemId(kind, externalId),
  kind,
  sourceId: kind === 'jira' ? 'jira' : 'github',
  externalId,
  title,
  summary: '',
  url: `https://example.test/${externalId}`,
  workspaceKey: null,
  metadata: branch === undefined ? {} : { branch },
  updatedAt: '2026-12-07T10:00:00.000Z' as IsoDate,
  fingerprint: 'f',
});

describe('projectsOf', () => {
  it('collects the project prefixes of the Jira tickets present', () => {
    expect(projectsOf([item('jira', 'PLAT-1'), item('jira', 'web-2'), item('github-pr', 'acme/web#1')])).toEqual(
      new Set(['PLAT', 'WEB']),
    );
  });
});

describe('jiraKeysOf', () => {
  const projects = new Set(['PLAT']);

  it('reads a ticket’s own key', () => {
    expect(jiraKeysOf(item('jira', 'PLAT-12'), projects)).toEqual(['PLAT-12']);
  });

  it('reads known-project keys from a PR’s title and branch, uppercased, distinct, in order', () => {
    const pr = item('github-pr', 'acme/web#1', 'PLAT-12 and plat-13: login, PLAT-12 again', 'fix-123-plat-14');
    expect(jiraKeysOf(pr, projects)).toEqual(['PLAT-12', 'PLAT-13', 'PLAT-14']);
  });

  it('drops keys of unknown projects, and never reads part of a longer key', () => {
    expect(jiraKeysOf(item('github-pr', 'acme/web#1', 'XPLAT-482 elsewhere', 'PLAT-4821-other'), projects)).toEqual([
      'PLAT-4821',
    ]);
  });

  it('reads nothing from Slack messages, issues and alerts', () => {
    expect(jiraKeysOf(item('slack', 'C1-2', 'PLAT-12 is broken'), projects)).toEqual([]);
  });
});
