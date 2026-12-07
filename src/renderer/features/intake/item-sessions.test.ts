import { describe, expect, it } from 'vitest';
import { availableHandoffs, offersStart } from './item-sessions';
import { testItem } from './test-entries';

const others = [
  testItem('github-pr', 'web#4', { ci: 'failing' }),
  testItem('github-issue', 'api#3'),
  testItem('slack', 'C1-2'),
  testItem('alert', 'datadog:9'),
];

describe('offersStart', () => {
  it('offers Start on a Jira ticket', () => {
    expect(offersStart(testItem('jira', 'PLAT-482'))).toBe(true);
  });

  it('offers no Start on PRs, issues, Slack messages or alerts', () => {
    for (const item of others) expect(offersStart(item)).toBe(false);
  });
});

describe('availableHandoffs', () => {
  it('offers investigate on a Jira ticket and nothing elsewhere', () => {
    expect(availableHandoffs(testItem('jira', 'PLAT-482'))).toEqual(['investigate']);
    for (const item of others) expect(availableHandoffs(item)).toEqual([]);
  });
});
