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
