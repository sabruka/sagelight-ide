import { describe, expect, it } from 'vitest';
import { makeItem } from './testing/items';
import { DEFAULT_STATUS_TRANSLATIONS } from '@shared/statuses';
import { closableTicket, movableTicket } from './tickets';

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

describe('movableTicket', () => {
  const url = 'https://acme.atlassian.net/browse/PLAT-482';
  const at = (status: string) => makeItem('jira', 'PLAT-482', { url, metadata: { status } });
  const translations = { ...DEFAULT_STATUS_TRANSLATIONS, 'in-progress': ['Doing'] };

  it('gives a ticket In Progress to move to In Review, and one In Review to move to In QA, translations included', () => {
    const ticket = { key: 'PLAT-482', site: 'acme.atlassian.net', title: at('x').title };
    expect(movableTicket(at('In Progress'), 'in-review', translations)).toEqual(ticket);
    expect(movableTicket(at('doing'), 'in-review', translations)).toEqual(ticket);
    expect(movableTicket(at('Code Review'), 'in-qa', translations)).toEqual(ticket);
  });

  it('gives a ticket In QA to move to Done, and refuses one In Review', () => {
    const ticket = { key: 'PLAT-482', site: 'acme.atlassian.net', title: at('x').title };
    expect(movableTicket(at('In QA'), 'done', translations)).toEqual(ticket);
    expect(movableTicket(at('QA'), 'done', translations)).toEqual(ticket);
    expect(() => movableTicket(at('In Review'), 'done', translations)).toThrow(
      'PLAT-482 is In Review, not In QA, so it cannot be moved to Done.',
    );
  });

  it('refuses a ticket in any other status, and anything that is not a Jira ticket', () => {
    expect(() => movableTicket(at('In Review'), 'in-review', translations)).toThrow(
      'PLAT-482 is In Review, not In Progress, so it cannot be moved to In Review.',
    );
    expect(() => movableTicket(at('In Progress'), 'in-qa', translations)).toThrow('not In Review');
    expect(() => movableTicket(makeItem('github-pr', 'acme/web#7'), 'in-qa', translations)).toThrow(
      'acme/web#7 is not a Jira ticket, so it cannot be moved to In QA.',
    );
  });
});
