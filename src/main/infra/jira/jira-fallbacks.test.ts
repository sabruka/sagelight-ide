import { describe, expect, it } from 'vitest';
import { JiraFallbacks } from './jira-fallbacks';

describe('JiraFallbacks', () => {
  it('logs once per session, keeps the latest reason', () => {
    const lines: string[] = [];
    const fallbacks = new JiraFallbacks((line) => lines.push(line));
    fallbacks.record('first');
    fallbacks.record('second');
    fallbacks.record('third');
    expect(lines).toEqual(['[jira] API unavailable, used Claude: first']);
    expect(fallbacks.notice()).toBe('Jira API unavailable: used Claude (third)');
  });

  it('succeeded() clears the notice', () => {
    const fallbacks = new JiraFallbacks(() => {});
    expect(fallbacks.notice()).toBeNull();
    fallbacks.record('down');
    fallbacks.succeeded();
    expect(fallbacks.notice()).toBeNull();
  });
});
