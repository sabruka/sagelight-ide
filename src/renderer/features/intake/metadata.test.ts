import { describe, expect, it } from 'vitest';
import { approversLabel, isReadyToPickUp, metadataHighlights, readApprovers } from './metadata';

const now = new Date(2026, 11, 7, 14, 30);
const expectedDay = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(
  new Date(2026, 11, 20),
);
const texts = (metadata: Parameters<typeof metadataHighlights>[0]) =>
  metadataHighlights(metadata, now).map(({ text, tone }) => `${text}:${tone}`);

describe('metadataHighlights', () => {
  it('shows status, priority, due, CI and channel in that order', () => {
    expect(
      texts({ channel: '#eng', ci: 'failing', due: '2026-12-20', priority: 'High', status: 'In Progress', extra: 'x' }),
    ).toEqual(['In Progress:neutral', 'High:neutral', `due ${expectedDay}:neutral`, 'CI failing:bad', '#eng:neutral']);
  });

  it('shows an alert’s status, then its severity', () => {
    expect(texts({ provider: 'datadog', status: 'Alert', severity: 'P2', team: 'web' })).toEqual([
      'Alert:neutral',
      'P2:neutral',
    ]);
  });

  it('flags due dates by calendar day in local time', () => {
    expect(texts({ due: '2026-12-05' })).toEqual(['overdue 2d:bad']);
    expect(texts({ due: '2026-12-07' })).toEqual(['due today:bad']);
    expect(texts({ due: '2026-12-08' })).toEqual(['due tomorrow:warn']);
    expect(texts({ due: 'next sprint' })).toEqual(['due next sprint:neutral']);
  });

  it('flags an open PR nobody has approved as Needs approval, after CI, and a draft as DRAFT before both', () => {
    expect(texts({ ci: 'pending', approvals: 0, reviewDecision: 'review-required', draft: false })).toEqual([
      'CI running:warn',
      'Needs approval:bad',
    ]);
    expect(texts({ ci: 'passing', approvals: 0, reviewDecision: null, draft: true })).toEqual([
      'DRAFT:neutral',
      'CI passing:good',
      'Needs approval:bad',
    ]);
  });

  it('shows Review requested, after Needs approval, while the review channel asked for it in the last 48 hours', () => {
    const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
    expect(texts({ ci: 'passing', approvals: 0, reviewDecision: null, reviewRequestedAt: hoursAgo(47) })).toEqual([
      'CI passing:good',
      'Needs approval:bad',
      'Review requested:info',
    ]);
    expect(texts({ approvals: 1, reviewDecision: 'approved', reviewRequestedAt: hoursAgo(49) })).toEqual([]);
    expect(texts({ status: 'In Review', reviewRequestedAt: hoursAgo(1) })).toEqual(['In Review:neutral']);
  });

  it('makes Review requested open the asking Slack message when there is a link to it', () => {
    const recent = new Date(now.getTime() - 3_600_000).toISOString();
    const requested = (metadata: Parameters<typeof metadataHighlights>[0]) =>
      metadataHighlights(metadata, now).find((h) => h.key === 'review-requested');
    const link = 'https://invented.slack.com/archives/C0INVENTED/p1765098000000100';
    expect(requested({ approvals: 0, reviewRequestedAt: recent, reviewRequestUrl: link })?.opens).toBe(
      'review-request',
    );
    expect(requested({ approvals: 0, reviewRequestedAt: recent })?.opens).toBeUndefined();
  });

  it('draws DRAFT as a grey badge, not plain text', () => {
    const draft = metadataHighlights({ approvals: 1, reviewDecision: 'approved', draft: true }, now);
    expect(draft).toEqual([{ key: 'draft', text: 'DRAFT', tone: 'neutral', badge: true }]);
  });

  it('says nothing about approval on an approved PR, or on items that are not PRs', () => {
    expect(texts({ ci: 'passing', approvals: 1, reviewDecision: 'approved', draft: false })).toEqual([
      'CI passing:good',
    ]);
    expect(texts({ status: 'In Progress' })).toEqual(['In Progress:neutral']);
  });

  it('skips empty and non-text values', () => {
    expect(texts({ status: '  ', priority: null, channel: false })).toEqual([]);
  });
});

describe('Jira status badges', () => {
  const jira = (status: string, extra: Record<string, string | boolean | null> = {}) =>
    metadataHighlights({ key: 'PLAT-1', status, assignment: 'assigned', ...extra }, now).filter((highlight) =>
      ['status', 'flag', 'merged'].includes(highlight.key),
    );
  const badge = (status: string, extra: Record<string, string | boolean | null> = {}) =>
    jira(status, extra).map(({ text, tone, badge }) => `${text}:${tone}${badge ? ':badge' : ''}`);

  it("colours a ticket's status by Jira's own category, whatever the status is called", () => {
    expect(badge('Refined', { statusCategory: 'to-do' })).toEqual(['Refined:neutral:badge']);
    expect(badge('Waiting for Review', { statusCategory: 'in-progress' })).toEqual(['Waiting for Review:good']);
    expect(badge('verify', { statusCategory: 'in-progress' })).toEqual(['verify:good']);
    expect(badge('*DONE*', { statusCategory: 'done' })).toEqual(['*DONE*:bad']);
  });

  it('without a category, reads the name: waiting and backlog grey, in progress, review and QA green, done red', () => {
    for (const status of [
      'Backlog',
      'Waiting for Dev',
      'Waiting Triage',
      'Awaiting Triage',
      'Ready for Dev',
      '*TODO*',
      'Next',
    ]) {
      expect(badge(status)).toEqual([`${status}:neutral:badge`]);
    }
    for (const status of ['In Progress', 'In Review', 'In QA', 'Code Review', 'Testing']) {
      expect(badge(status)).toEqual([`${status}:good`]);
    }
    for (const status of ['Done', '*DONE*', 'Closed', 'Resolved', "Won't Do", 'Cancelled']) {
      expect(badge(status)).toEqual([`${status}:bad`]);
    }
  });

  it('adds a red Has Flag after the status on a flagged ticket, and nothing on one without a flag', () => {
    expect(badge('In Progress', { statusCategory: 'in-progress', flagged: true })).toEqual([
      'In Progress:good',
      'Has Flag:bad',
    ]);
    expect(badge('In Progress', { flagged: false })).toEqual(['In Progress:good']);
  });

  it('adds a blue PR(s) Merged on a ticket whose pull requests Jira shows merged', () => {
    expect(badge('In QA', { pullRequestsMerged: true })).toEqual(['In QA:good', 'PR(s) Merged:info']);
    expect(badge('In QA', { pullRequestsMerged: false })).toEqual(['In QA:good']);
  });

  it('colors a status by the translation main joined on, keeping its own name', () => {
    expect(badge('Doing', { ideStatus: 'in-progress' })).toEqual(['Doing:good']);
  });

  it('leaves the status of anything but a ticket as plain text', () => {
    expect(metadataHighlights({ provider: 'datadog', status: 'Done' }, now)[0]).toEqual({
      key: 'status',
      text: 'Done',
      tone: 'neutral',
    });
  });
});

describe('who else holds it', () => {
  const holder = (metadata: Record<string, string | number | boolean | null>) =>
    metadataHighlights(metadata, now)
      .filter((highlight) => highlight.key === 'assignee' || highlight.key === 'author')
      .map(({ text, tone }) => `${text}:${tone}`);

  it('puts a blue Assigned to on a ticket someone else holds, right after its status and flag', () => {
    const highlights = metadataHighlights(
      { key: 'PLAT-1', status: 'In Progress', flagged: true, assignment: 'assigned', assignedTo: 'Dana Reyes' },
      now,
    );
    expect(highlights.slice(0, 3).map(({ key, text, tone }) => `${key}:${text}:${tone}`)).toEqual([
      'status:In Progress:good',
      'flag:Has Flag:bad',
      'assignee:Assigned to: Dana Reyes:info',
    ]);
  });

  it('says nothing on a ticket the owner holds, nobody holds, or stored before Sagelight asked', () => {
    expect(holder({ key: 'PLAT-1', status: 'Open', assignment: 'assigned', assignedTo: null })).toEqual([]);
    expect(holder({ key: 'PLAT-1', status: 'Open', assignment: 'unassigned', assignedTo: null })).toEqual([]);
    expect(holder({ key: 'PLAT-1', status: 'Open', assignment: 'assigned' })).toEqual([]);
  });

  it("puts a blue Author on someone else's PR, and nothing on the owner's own", () => {
    const pr = { repo: 'acme/web', number: 7, approvals: 1, author: 'octo-lee' };
    expect(holder({ ...pr, role: 'review-requested' })).toEqual(['Author: octo-lee:info']);
    expect(holder({ ...pr, role: 'author' })).toEqual([]);
    expect(holder({ ...pr, role: 'review-requested', author: null })).toEqual([]);
  });
});

describe('nobody holds a ticket you worked on', () => {
  const assignee = (metadata: Record<string, string | boolean | null>, workedOn: boolean) =>
    metadataHighlights(metadata, now, { workedOn }).filter((highlight) => highlight.key === 'assignee');
  const nobodys = { key: 'PLAT-1', status: 'In Progress', assignment: 'assigned', noAssignee: true };

  it('puts a blue Assigned to: Unassigned on it while it is unfinished', () => {
    expect(assignee(nobodys, true)).toEqual([{ key: 'assignee', text: 'Assigned to: Unassigned', tone: 'info' }]);
    expect(assignee({ key: 'PLAT-2', status: 'In Progress', assignment: 'unassigned' }, true)).toEqual([
      { key: 'assignee', text: 'Assigned to: Unassigned', tone: 'info' },
    ]);
  });

  it('says nothing when you never worked on it, it is finished, or someone holds it', () => {
    expect(assignee(nobodys, false)).toEqual([]);
    expect(assignee({ key: 'PLAT-2', status: 'To Do', assignment: 'unassigned' }, false)).toEqual([]);
    expect(assignee({ ...nobodys, status: 'Done' }, true)).toEqual([]);
    expect(assignee({ ...nobodys, noAssignee: false }, true)).toEqual([]);
  });
});

describe('isReadyToPickUp', () => {
  it('is true only for unassigned items', () => {
    expect(isReadyToPickUp({ assignment: 'unassigned' })).toBe(true);
    expect(isReadyToPickUp({ assignment: 'me' })).toBe(false);
    expect(isReadyToPickUp({})).toBe(false);
  });
});

describe('approvers', () => {
  it('reads the approving logins, none when the PR has no approvals', () => {
    expect(readApprovers({ approvedBy: 'alice,bob,carol' })).toEqual(['alice', 'bob', 'carol']);
    expect(readApprovers({ approvedBy: '' })).toEqual([]);
    expect(readApprovers({})).toEqual([]);
  });

  it('names two approvers, then counts the rest', () => {
    expect(approversLabel(['alice'])).toBe('alice');
    expect(approversLabel(['alice', 'bob'])).toBe('alice, bob');
    expect(approversLabel(['alice', 'bob', 'carol'])).toBe('alice, bob +1');
    expect(approversLabel(['alice', 'bob', 'carol', 'dan'])).toBe('alice, bob +2');
  });
});
