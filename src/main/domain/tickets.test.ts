import { describe, expect, it } from 'vitest';
import { makeItem } from './testing/items';
import { closableTicket, movableToInReview } from './tickets';

describe('closableTicket', () => {
  it('gives the key and the Jira site of a ticket', () => {
    const item = makeItem('jira', 'PLAT-482', { url: 'https://acme.atlassian.net/browse/PLAT-482' });

    expect(closableTicket(item)).toEqual({ key: 'PLAT-482', site: 'acme.atlassian.net', title: item.title });
  });

  it('refuses anything that is not a Jira ticket', () => {
    expect(() => closableTicket(makeItem('github-pr', 'acme/web#7'))).toThrow(
      'acme/web#7 is not a Jira ticket, so it cannot be closed as Won’t Do.',
    );
  });

  it('refuses a ticket whose key or link is not plain Jira, so nothing else reaches the prompt', () => {
    const odd = makeItem('jira', 'PLAT-1; rm -rf ~', { url: 'https://acme.atlassian.net/browse/PLAT-1' });
    const offSite = makeItem('jira', 'PLAT-2', { url: 'https://evil.test/browse/PLAT-2' });

    expect(() => closableTicket(odd)).toThrow('not a Jira key');
    expect(() => closableTicket(offSite)).toThrow('not a Jira link');
  });
});

describe('movableToInReview', () => {
  const url = 'https://acme.atlassian.net/browse/PLAT-482';

  it('gives a ticket that is In Progress', () => {
    const item = makeItem('jira', 'PLAT-482', { url, metadata: { status: 'In Progress' } });
    expect(movableToInReview(item)).toEqual({ key: 'PLAT-482', site: 'acme.atlassian.net', title: item.title });
  });

  it('refuses a ticket in any other status, and anything that is not a Jira ticket', () => {
    const inReview = makeItem('jira', 'PLAT-482', { url, metadata: { status: 'In Review' } });
    expect(() => movableToInReview(inReview)).toThrow('PLAT-482 is In Review, not In Progress');
    expect(() => movableToInReview(makeItem('github-pr', 'acme/web#7'))).toThrow(
      'acme/web#7 is not a Jira ticket, so it cannot be moved to In Review.',
    );
  });
});
