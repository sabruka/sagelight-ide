import { describe, expect, it } from 'vitest';
import { testItem } from './test-entries';
import { describeSource, rowTitle } from './presentation';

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

describe('describeSource', () => {
  const now = new Date('2026-12-09T10:00:00Z');
  const finishedAt = '2026-12-09T09:59:00.000Z' as never;

  it("an ok chip's detail adds the notice on its own line", () => {
    const plain = describeSource({ state: 'ok', finishedAt, count: 3 }, now);
    const noticed = describeSource({ state: 'ok', finishedAt, count: 3, notice: 'Jira API unavailable' }, now);
    expect(noticed.detail).toBe(`${plain.detail}\nJira API unavailable`);
    expect(plain.detail).not.toContain('\n');
  });
});
