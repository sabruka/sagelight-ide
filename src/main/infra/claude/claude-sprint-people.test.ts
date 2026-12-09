import { describe, expect, it } from 'vitest';
import type { ClaudeRunner, StructuredQuery } from '../../domain/ports';
import { ClaudeSprintPeople, JIRA_SEARCH, sprintBoardJql } from './claude-sprint-people';
import { deps } from './testing';

const ticket = { key: 'GG-2014', site: 'acme.atlassian.net', title: 'Fix the school activity API' };
const signal = new AbortController().signal;

function scriptedRun(answer: unknown, calls: [string, Record<string, unknown>][] = []) {
  const queries: StructuredQuery[] = [];
  const verdicts: boolean[] = [];
  const runner: ClaudeRunner = {
    runStructured: async (query) => {
      queries.push(query);
      for (const [tool, input] of calls) verdicts.push(query.canUseTool?.(tool, input) ?? true);
      return answer;
    },
  };
  return { runner, queries, verdicts };
}

describe('sprintBoardJql', () => {
  it("searches the ticket's sprint by name, escaped, else its project's open sprints", () => {
    expect(sprintBoardJql(ticket, 'GG Sprint 10')).toBe('sprint = "GG Sprint 10" AND assignee is not EMPTY');
    expect(sprintBoardJql(ticket, 'Say "hi" \\ bye')).toBe(
      'sprint = "Say \\"hi\\" \\\\ bye" AND assignee is not EMPTY',
    );
    expect(sprintBoardJql(ticket, null)).toBe('project = GG AND sprint in openSprints() AND assignee is not EMPTY');
  });
});

describe('ClaudeSprintPeople', () => {
  it('lets through only that search on that site, any page of it, and gives each assignee once, by name', async () => {
    const jql = sprintBoardJql(ticket, 'GG Sprint 10');
    const search = (input: Record<string, unknown> = {}): [string, Record<string, unknown>] => [
      JIRA_SEARCH,
      { cloudId: 'acme.atlassian.net', jql, fields: ['assignee'], maxResults: 100, ...input },
    ];
    const { runner, queries, verdicts } = scriptedRun(
      {
        people: [
          { accountId: 'acct-sam', displayName: 'Sam Quinn' },
          { accountId: 'acct-ana', displayName: 'Ana Ortiz' },
          { accountId: 'acct-sam', displayName: 'Sam Quinn' },
        ],
      },
      [
        search(),
        search({ nextPageToken: 'page-2' }),
        search({ jql: 'project = GG' }),
        search({ cloudId: 'evil.atlassian.net' }),
        ['mcp__claude_ai_Atlassian_MCP__editJiraIssue', { cloudId: 'acme.atlassian.net' }],
      ],
    );

    const people = await new ClaudeSprintPeople(deps(runner)).sprintPeople(ticket, 'GG Sprint 10', signal);

    expect(people.map((person) => person.displayName)).toEqual(['Ana Ortiz', 'Sam Quinn']);
    expect(verdicts).toEqual([true, true, false, false, false]);
    expect(queries[0]).toMatchObject({ allowedTools: [JIRA_SEARCH], model: 'fetch-model' });
    expect(queries[0]?.prompt).toContain(JSON.stringify(jql));
  });
});
