import { describe, expect, it } from 'vitest';
import { assess, heuristicRankings, HeuristicPrioritizer } from './heuristic';
import { iso, makeItem } from './testing/items';

const now = new Date(2026, 11, 7, 10, 0); // local time, Monday 7 Dec 2026

describe('heuristic ranking', () => {
  it('puts a review request above the owner’s own open PR', () => {
    const review = makeItem('github-pr', 'acme/api#1', { metadata: { role: 'review-requested' } });
    const mine = makeItem('github-pr', 'acme/api#2', { metadata: { role: 'author', ci: 'passing' } });

    const rankings = heuristicRankings([mine, review], now);

    expect(rankings.get(review.id)?.rank).toBe(1);
    expect(rankings.get(mine.id)?.rank).toBe(2);
  });

  it('weighs the owner’s own open PRs above work of the same urgency, but not their drafts', () => {
    const mine = makeItem('github-pr', 'acme/api#2', { metadata: { role: 'author', draft: false } });
    const draft = makeItem('github-pr', 'acme/api#4', { metadata: { role: 'author', draft: true } });
    const ticket = makeItem('jira', 'PLAT-7', { metadata: { priority: 'Medium' } });
    const dm = makeItem('slack', 'D1/1', { metadata: { isDm: true } });
    const approved = makeItem('github-pr', 'acme/api#5', {
      metadata: { role: 'author', draft: false, reviewDecision: 'approved', approvedBy: 'jo-lee' },
    });

    const rankings = heuristicRankings([ticket, draft, dm, mine, approved], now);

    expect([approved, dm, mine, ticket, draft].map((item) => rankings.get(item.id)?.rank)).toEqual([1, 2, 3, 4, 5]);
  });

  it('puts the oldest of the owner’s equally urgent PRs first, by when each was opened', () => {
    const pr = (id: string, createdAt: string, updatedAt: string) =>
      makeItem('github-pr', id, { updatedAt: iso(updatedAt), metadata: { role: 'author', draft: false, createdAt } });
    const newer = pr('acme/web#2', '2026-12-03T09:00:00.000Z', '2026-12-01T09:00:00Z');
    const older = pr('acme/web#3', '2026-11-01T09:00:00.000Z', '2026-12-06T09:00:00Z');

    const rankings = heuristicRankings([newer, older], now);

    expect([older, newer].map((item) => rankings.get(item.id)?.rank)).toEqual([1, 2]);
  });

  it('names the approvers and the CI state of an approved PR', () => {
    const pr = (metadata: object) =>
      makeItem('github-pr', 'acme/api#3', { metadata: { role: 'author', reviewDecision: 'approved', ...metadata } });

    expect(assess(pr({ approvedBy: 'jo-lee,priya-s', ci: 'passing' }), now).rationale).toBe(
      'Approved (jo-lee, priya-s) with passing CI',
    );
    expect(assess(pr({ approvedBy: 'jo-lee', ci: 'pending' }), now).rationale).toBe('Approved (jo-lee); CI pending');
    expect(assess(pr({ approvedBy: '', ci: null }), now).rationale).toBe('Approved');
  });

  it('raises an approved PR with unanswered comments to a change request, naming who waits', () => {
    const pr = makeItem('github-pr', 'acme/api#3', {
      metadata: {
        role: 'author',
        draft: false,
        reviewDecision: 'approved',
        approvedBy: 'jo-lee',
        ci: 'passing',
        unanswered: 2,
        unansweredFrom: 'wongbsn,emmafattori14',
      },
    });
    const changes = makeItem('github-pr', 'acme/api#4', {
      metadata: { role: 'author', draft: false, reviewDecision: 'changes-requested' },
    });

    expect(assess(pr, now)).toMatchObject({
      score: assess(changes, now).score,
      rationale: 'Approved (jo-lee), but 2 comments wait on you (wongbsn, emmafattori14)',
    });
  });

  it('raises the owner’s unapproved PR with comments waiting on them to a change request too', () => {
    const pr = makeItem('github-pr', 'acme/api#3', {
      metadata: {
        role: 'author',
        draft: false,
        reviewDecision: 'review-required',
        unanswered: 1,
        unansweredFrom: 'coderabbitai',
      },
    });
    const changes = makeItem('github-pr', 'acme/api#4', {
      metadata: { role: 'author', draft: false, reviewDecision: 'changes-requested' },
    });

    expect(assess(pr, now)).toMatchObject({
      score: assess(changes, now).score,
      rationale: '1 comment waits on you (coderabbitai)',
    });
  });

  it('lifts overdue Jira work above higher-priority work that is not due', () => {
    const overdue = makeItem('jira', 'PLAT-1', { metadata: { priority: 'Medium', due: '2026-12-04' } });
    const high = makeItem('jira', 'PLAT-2', { metadata: { priority: 'High' } });

    const rankings = heuristicRankings([high, overdue], now);

    expect(rankings.get(overdue.id)).toMatchObject({
      rank: 1,
      horizon: 'short',
      rationale: 'Medium priority; overdue by 3d',
    });
    expect(rankings.get(high.id)).toMatchObject({ rank: 2, rationale: 'High priority' });
  });

  it('marks work due within two days as short-term even when its score is low', () => {
    const soon = makeItem('jira', 'PLAT-3', { metadata: { priority: 'Low', due: '2026-12-09' } });

    expect(assess(soon, now)).toMatchObject({ horizon: 'short', rationale: 'Low priority; due in 2d' });
  });

  it('ranks ready-to-pick-up tickets below assigned ones', () => {
    const ready = makeItem('jira', 'PLAT-4', { metadata: { assignment: 'unassigned', priority: 'High' } });
    const assigned = makeItem('jira', 'PLAT-5', { metadata: { assignment: 'assigned', priority: 'Low' } });

    const rankings = heuristicRankings([ready, assigned], now);

    expect(rankings.get(assigned.id)?.rank).toBe(1);
    expect(rankings.get(ready.id)).toMatchObject({ rank: 2, horizon: 'long', rationale: 'Ready to pick up' });
  });

  it('ranks a team alert above a review request and a high-priority ticket, as short-term work', () => {
    const monitor = makeItem('alert', 'datadog-monitor:101', {
      metadata: { alertType: 'datadog-monitor', status: 'Alert', severity: 'P2', team: 'web' },
    });
    const review = makeItem('github-pr', 'acme/api#1', { metadata: { role: 'review-requested' } });
    const high = makeItem('jira', 'PLAT-2', { metadata: { priority: 'Highest' } });

    const rankings = heuristicRankings([high, review, monitor], now);

    expect(rankings.get(monitor.id)).toMatchObject({
      rank: 1,
      horizon: 'short',
      rationale: 'Monitor alerting (P2) for web',
    });
  });

  it('puts an active incident above an alerting monitor, and a warning below both', () => {
    const alert = (id: string, metadata: object) => makeItem('alert', id, { metadata: { team: 'web', ...metadata } });
    const incident = alert('datadog-incident:7', {
      alertType: 'datadog-incident',
      status: 'active',
      severity: 'SEV-2',
    });
    const alerting = alert('datadog-monitor:1', { alertType: 'datadog-monitor', status: 'Alert', severity: null });
    const warning = alert('datadog-monitor:2', { alertType: 'datadog-monitor', status: 'Warn', severity: null });
    const sentry = alert('sentry-issue:WEB-1A', { alertType: 'sentry-issue', status: 'unresolved', severity: 'error' });

    const rankings = heuristicRankings([warning, sentry, alerting, incident], now);

    expect([incident, alerting, sentry, warning].map((item) => rankings.get(item.id)?.rank)).toEqual([1, 2, 3, 4]);
    expect(rankings.get(incident.id)?.rationale).toBe('Active incident (SEV-2) for web');
    expect(rankings.get(warning.id)?.rationale).toBe('Monitor warning for web');
  });

  it('says when an unanswered Slack message is an on-call question', () => {
    const onCall = makeItem('slack', 'C9/1', { metadata: { isDm: false, onCall: true } });

    expect(assess(onCall, now).rationale).toBe('Unanswered on-call question');
  });

  it('weighs a Slack review request asked of the team below the owner’s assigned tickets and own open PRs', () => {
    const team = makeItem('slack', 'C9/3', { metadata: { isDm: false, onCall: false, reviewRequest: true } });
    const ticket = makeItem('jira', 'PLAT-1', { metadata: { assignment: 'assigned' } });
    const mine = makeItem('github-pr', 'acme/api#8', { metadata: { role: 'author' } });

    expect(assess(team, now)).toMatchObject({ rationale: 'Review asked of the team on Slack' });
    expect(assess(team, now).score).toBeLessThan(assess(ticket, now).score);
    expect(assess(team, now).score).toBeLessThan(assess(mine, now).score);
  });

  it('weighs a Slack review request that names the owner like a review-requested PR, above other Slack messages', () => {
    const request = makeItem('slack', 'C9/2', {
      metadata: { isDm: false, onCall: false, reviewRequest: true, mention: true },
    });
    const dm = makeItem('slack', 'D1/1', { metadata: { isDm: true } });
    const review = makeItem('github-pr', 'acme/api#7', { metadata: { role: 'review-requested' } });

    expect(assess(request, now)).toMatchObject({
      score: assess(review, now).score,
      rationale: 'Review requested on Slack',
    });
    expect(assess(request, now).score).toBeGreaterThan(assess(dm, now).score);
  });

  it('breaks ties by putting the item that has waited longest first', () => {
    const newer = makeItem('slack', 'C1/1', { updatedAt: iso('2026-12-06T09:00:00Z') });
    const older = makeItem('slack', 'C1/2', { updatedAt: iso('2026-12-03T09:00:00Z') });

    const rankings = heuristicRankings([newer, older], now);

    expect(rankings.get(older.id)?.rank).toBe(1);
  });

  it('gives every item a unique rank from 1 to n', async () => {
    const items = [
      makeItem('github-issue', 'acme/api#9'),
      makeItem('slack', 'D1/1', { metadata: { isDm: true } }),
      makeItem('jira', 'PLAT-6'),
      makeItem('github-pr', 'acme/web#3', { metadata: { role: 'author', draft: true } }),
    ];

    const result = await new HeuristicPrioritizer({ now: () => now }).rank(items);

    expect(result.rankedBy).toBe('heuristic');
    expect([...result.rankings.values()].map((r) => r.rank).sort()).toEqual([1, 2, 3, 4]);
  });
});
