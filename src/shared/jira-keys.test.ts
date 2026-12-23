import { describe, expect, it } from 'vitest';
import { itemId, type IntakeItem, type IsoDate, type ItemKind } from './domain';
import { jiraKeysOf, parentTicketOf, projectsOf, reviewSessionTitle, ticketOfPullRequest } from './jira-keys';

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

describe('ticketOfPullRequest', () => {
  it('prefers a key from a known project, wherever it sits', () => {
    const pr = item('github-pr', 'acme/web#1', 'Bump UTF-8 handling', 'plat-12-utf');
    expect(ticketOfPullRequest(pr, new Set(['PLAT']))).toBe('PLAT-12');
  });

  it('falls back to a key written in capitals, title first, then branch', () => {
    expect(ticketOfPullRequest(item('github-pr', 'acme/web#1', 'GG-7: fix', 'PLAT-3'), new Set())).toBe('GG-7');
    expect(ticketOfPullRequest(item('github-pr', 'acme/web#1', 'Fix login', 'PLAT-3-login'), new Set())).toBe('PLAT-3');
  });

  it('reads no key from a lowercase branch of an unknown project', () => {
    expect(ticketOfPullRequest(item('github-pr', 'acme/web#1', 'Fix login', 'fix-123-login'), new Set())).toBeNull();
  });
});

describe('reviewSessionTitle', () => {
  it('names the session for the ticket, else for the PR', () => {
    expect(reviewSessionTitle(item('github-pr', 'acme/web#1', 'PLAT-12 Fix login'), new Set())).toBe(
      'Review Request: PLAT-12',
    );
    expect(reviewSessionTitle(item('github-pr', 'acme/web#1', 'Fix login'), new Set())).toBe(
      'Review Request: acme/web#1',
    );
  });
});

describe('parentTicketOf', () => {
  const ticket = item('jira', 'GG-1300', 'Grade reverts on a Clever re-import');
  const other = item('jira', 'GG-1301', 'Lock the grade');

  it('is the one ticket in Intake the PR’s branch or title names', () => {
    const pr = item('github-pr', 'acme/app#3999', 'Lock the grade', 'bugfix/GG-1300_LockGrade');
    expect(parentTicketOf(pr, [ticket, other, pr])).toBe(ticket);
  });

  it('is null for a PR naming no ticket in Intake, or two, and for anything but a PR', () => {
    const lone = item('github-pr', 'acme/app#1', 'Tidy the footer', 'tidy-footer');
    const elsewhere = item('github-pr', 'acme/app#2', 'GG-9 elsewhere');
    const both = item('github-pr', 'acme/app#3', 'GG-1300 and GG-1301');
    expect(parentTicketOf(lone, [ticket, lone])).toBeNull();
    expect(parentTicketOf(elsewhere, [ticket, elsewhere])).toBeNull();
    expect(parentTicketOf(both, [ticket, other, both])).toBeNull();
    expect(parentTicketOf(ticket, [ticket])).toBeNull();
  });
});
