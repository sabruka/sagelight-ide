import { describe, expect, it } from 'vitest';
import { availableHandoffs, offersStart } from './item-launch';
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

describe('availableHandoffs', () => {
  it('offers investigate on a Jira ticket and nothing elsewhere', () => {
    expect(availableHandoffs(ticket)).toEqual(['investigate']);
    for (const item of [message, ...others]) expect(availableHandoffs(item)).toEqual([]);
  });
});
