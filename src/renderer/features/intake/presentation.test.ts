import { describe, expect, it } from 'vitest';
import { testItem } from './test-entries';
import { rowTitle } from './presentation';

describe('rowTitle', () => {
  it('leads a Jira ticket with its key', () => {
    expect(rowTitle({ ...testItem('jira', 'SAMPLE-000'), title: 'Title' })).toBe('SAMPLE-000: Title');
  });

  it('does not repeat a key the title already starts with', () => {
    expect(rowTitle({ ...testItem('jira', 'SAMPLE-000'), title: 'SAMPLE-000: Title' })).toBe('SAMPLE-000: Title');
  });

  it('leaves every other kind as it is', () => {
    expect(rowTitle({ ...testItem('github-pr', 'acme/web#7'), title: 'Title' })).toBe('Title');
  });
});
