import { describe, expect, it } from 'vitest';
import type { IntakeItem, OpenSessions } from '@shared/domain';
import { launchPurpose, linkedPullRequests, mergeablePullRequest, offersStart, primaryAction } from './item-launch';
import { testItem } from './test-entries';

const ticket = testItem('jira', 'PLAT-482');
const message = testItem('slack', 'C1-2');
const others = [
  testItem('github-pr', 'web#4', { ci: 'failing' }),
  testItem('github-issue', 'api#3'),
  testItem('alert', 'datadog:9'),
];

describe('offersStart', () => {
  it('offers Start on a Jira ticket and a Slack message', () => {
    expect(offersStart(ticket)).toBe(true);
    expect(offersStart(message)).toBe(true);
  });

  it('offers no Start on PRs, issues or alerts', () => {
    for (const item of others) expect(offersStart(item)).toBe(false);
  });
});

describe('launchPurpose', () => {
  it('QAs a ticket In QA and starts every other ticket and message', () => {
    expect(launchPurpose(testItem('jira', 'PLAT-1', { status: ' in QA ' }))).toBe('qa');
    expect(launchPurpose(testItem('jira', 'PLAT-1', { status: 'In Review' }))).toBe('pick-up');
    expect(launchPurpose(ticket)).toBe('pick-up');
    expect(launchPurpose(message)).toBe('pick-up');
    for (const item of others) expect(launchPurpose(item)).toBeNull();
  });
});

const inReview = testItem('jira', 'PLAT-482', { status: 'In Review' });

/** A PR in a state GitHub would merge, approved by a person, unless overridden. */
const pr = (externalId: string, metadata: IntakeItem['metadata'] = {}, title = `PR ${externalId}`): IntakeItem => ({
  ...testItem('github-pr', externalId, {
    branch: 'main-work',
    mergeState: 'clean',
    mergeMethods: 'squash,merge',
    approvedBy: 'ana',
    approvals: 1,
    draft: false,
    ...metadata,
  }),
  title,
});

describe('linkedPullRequests', () => {
  it('links PRs whose title or branch names the key, in any case, and not a longer key', () => {
    const byTitle = pr('web#1', {}, 'PLAT-482: fix the login timeout');
    const byBranch = pr('web#2', { branch: 'plat-482-login' });
    const longer = pr('web#3', { branch: 'PLAT-4821-other' }, 'XPLAT-482 elsewhere');
    expect(linkedPullRequests(inReview, [byTitle, byBranch, longer, message])).toEqual([byTitle, byBranch]);
  });
});

describe('mergeablePullRequest', () => {
  const linked = (metadata: IntakeItem['metadata']) => pr('web#1', { branch: 'PLAT-482', ...metadata });

  it('offers the first allowed method of an approved, mergeable linked PR', () => {
    const ready = linked({ mergeMethods: 'merge,rebase' });
    expect(mergeablePullRequest(inReview, [ready])).toEqual({ pr: ready, method: 'merge' });
  });

  it.each([
    ['not In Review', testItem('jira', 'PLAT-482', { status: 'In QA' }), {}],
    ['no human approval', inReview, { approvedBy: '', approvals: 0 }],
    ['only an ignored reviewer approved', inReview, { approvedBy: '', approvals: 0, ignoredApprovers: 'bot' }],
    ['blocked by GitHub', inReview, { mergeState: 'blocked' }],
    ['conflicts', inReview, { mergeState: 'dirty' }],
    ['a draft', inReview, { draft: true }],
  ])('offers nothing when %s', (_label, ticketItem, metadata) => {
    expect(mergeablePullRequest(ticketItem, [linked(metadata)])).toBeNull();
  });
});

describe('primaryAction', () => {
  const none: OpenSessions = {};

  it('leads with Merge PR, then Resume, then QA or Start', () => {
    const ready = pr('web#1', { branch: 'PLAT-482' });
    const open: OpenSessions = { [inReview.id]: ['pick-up'] };
    expect(primaryAction(inReview, [ready], open)).toEqual({ kind: 'merge', pr: ready, method: 'squash' });
    expect(primaryAction(inReview, [], open)).toEqual({ kind: 'resume', purpose: 'pick-up' });
    expect(primaryAction(inReview, [], none)).toEqual({ kind: 'launch', purpose: 'pick-up' });
  });

  it('resumes only a session for what the ticket needs now', () => {
    const inQa = testItem('jira', 'PLAT-482', { status: 'In QA' });
    expect(primaryAction(inQa, [], { [inQa.id]: ['pick-up'] })).toEqual({ kind: 'launch', purpose: 'qa' });
    expect(primaryAction(inQa, [], { [inQa.id]: ['qa'] })).toEqual({ kind: 'resume', purpose: 'qa' });
  });

  it('has nothing for PRs, issues and alerts', () => {
    for (const item of others) expect(primaryAction(item, [], none)).toBeNull();
  });
});
