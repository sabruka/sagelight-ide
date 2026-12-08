import { describe, expect, it } from 'vitest';
import type { ClaudeRunner, StructuredQuery } from '../../domain/ports';
import { ClaudeTicketCloser, JIRA_COMMENT, JIRA_READ, JIRA_TRANSITION, WONT_DO } from './claude-ticket-closer';
import { deps } from './testing';

const ticket = { key: 'PLAT-482', site: 'acme.atlassian.net', title: 'Debounce the search box' };
const comment = 'Superseded by PLAT-500.';
const signal = new AbortController().signal;
const done = { closed: true, status: WONT_DO, resolution: null, error: null };

/** A run that tries the given tool calls through the query's gate, then answers. Records the query and the verdicts. */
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

const post = (input: Record<string, unknown> = {}): [string, Record<string, unknown>] => [
  JIRA_COMMENT,
  { cloudId: 'acme.atlassian.net', issueIdOrKey: 'PLAT-482', commentBody: comment, ...input },
];
const list = (input: Record<string, unknown> = {}): [string, Record<string, unknown>] => [
  JIRA_READ,
  { name: 'listJiraIssueTransitions', cloudId: 'acme.atlassian.net', inputs: { issueIdOrKey: 'PLAT-482' }, ...input },
];
/** The done transition, `*DONE*` on some boards, with the resolution set to Won't Do. */
const resolve = (input: Record<string, unknown> = {}): [string, Record<string, unknown>] => [
  JIRA_TRANSITION,
  {
    cloudId: 'acme.atlassian.net',
    issueIdOrKey: 'PLAT-482',
    transition: { id: '81' },
    fields: [{ name: 'Resolution', value: { name: WONT_DO } }],
    ...input,
  },
];
const move = (input: Record<string, unknown> = {}): [string, Record<string, unknown>] => [
  JIRA_TRANSITION,
  { cloudId: 'acme.atlassian.net', issueIdOrKey: 'PLAT-482', targetStatus: { name: WONT_DO }, ...input },
];

describe('ClaudeTicketCloser', () => {
  it('asks the ticket-closer agent, with only comment and transition, to comment then close the ticket', async () => {
    const { runner, queries } = scriptedRun(done, [post(), move()]);

    await new ClaudeTicketCloser(deps(runner)).closeWontDo(ticket, comment, signal);

    expect(queries[0]).toMatchObject({
      systemPrompt: 'ticket-closer system prompt',
      model: 'fetch-model',
      allowedTools: [JIRA_READ, JIRA_COMMENT, JIRA_TRANSITION],
      maxTurns: 8,
    });
    expect(queries[0]?.prompt).toContain('listJiraIssueTransitions');
    expect(queries[0]?.prompt).toContain('Resolution');
    expect(queries[0]?.prompt).toContain('PLAT-482');
    expect(queries[0]?.prompt).toContain('acme.atlassian.net');
    expect(queries[0]?.prompt).toContain(comment);
  });

  it('lets through one exact comment, then one move to Won’t Do on that ticket, and refuses the rest', async () => {
    const { runner, verdicts } = scriptedRun(done, [
      move(),
      post({ commentBody: `${comment} ` }),
      post({ issueIdOrKey: 'PLAT-483' }),
      post({ commentId: '10001' }),
      post({ cloudId: 'other.atlassian.net' }),
      ['mcp__claude_ai_Atlassian_MCP__editJiraIssue', { issueIdOrKey: 'PLAT-482' }],
      post(),
      post(),
      move({ targetStatus: { name: 'Done' } }),
      move({ issueIdOrKey: 'PLAT-483' }),
      move({ assignToBacklog: true }),
      move({ targetStatus: undefined, transition: { name: WONT_DO } }),
      move(),
    ]);

    await new ClaudeTicketCloser(deps(runner)).closeWontDo(ticket, comment, signal);

    expect(verdicts).toEqual([false, false, false, false, false, false, true, false, false, false, false, true, false]);
  });

  it("lets the run list this ticket's transitions, and read nothing else", async () => {
    const { runner, verdicts } = scriptedRun(done, [
      list(),
      list({ cloudId: undefined, inputs: { issueIdOrKey: 'PLAT-482', cloudId: 'acme.atlassian.net' } }),
      list({ inputs: { issueIdOrKey: 'PLAT-483' } }),
      list({ cloudId: 'other.atlassian.net' }),
      list({ name: 'searchJiraIssuesUsingJql' }),
      list({ responseFields: ['key'], expand: 'transitions.fields', inputs: { issueIdOrKey: 'PLAT-482' } }),
      post(),
      move(),
    ]);

    await new ClaudeTicketCloser(deps(runner)).closeWontDo(ticket, comment, signal);

    expect(verdicts).toEqual([true, true, false, false, false, false, true, true]);
  });

  it("without a Won't Do status, lets through one done transition that sets only the resolution to Won't Do", async () => {
    const { runner, verdicts } = scriptedRun({ ...done, status: '*DONE*', resolution: WONT_DO }, [
      resolve(),
      post(),
      resolve({ fields: [{ name: 'Resolution', value: 'Done' }] }),
      resolve({ fields: undefined }),
      resolve({
        fields: [
          { name: 'Resolution', value: { name: WONT_DO } },
          { name: 'Assignee', value: { id: 'x' } },
        ],
      }),
      resolve({ update: { labels: [{ add: 'x' }] } }),
      resolve({ issueIdOrKey: 'PLAT-483' }),
      resolve({ transition: { id: '81' }, targetStatus: { name: '*DONE*' } }),
      resolve(),
      resolve(),
    ]);

    await new ClaudeTicketCloser(deps(runner)).closeWontDo(ticket, comment, signal);

    expect(verdicts).toEqual([false, true, false, false, false, false, false, false, true, false]);
  });

  it('takes the resolution by name, key or id, as text or as an option', async () => {
    for (const fields of [[{ key: 'resolution', value: WONT_DO }], [{ id: 'resolution', value: { name: WONT_DO } }]]) {
      const { runner, verdicts } = scriptedRun({ ...done, status: '*DONE*', resolution: WONT_DO }, [
        post(),
        resolve({ transition: undefined, targetStatus: { name: '*DONE*' }, fields }),
      ]);
      await new ClaudeTicketCloser(deps(runner)).closeWontDo(ticket, comment, signal);
      expect(verdicts).toEqual([true, true]);
    }
  });

  it("rejects when the ticket landed neither in Won't Do nor with the Won't Do resolution", async () => {
    const { runner } = scriptedRun({ ...done, status: '*DONE*', resolution: 'Done' }, [post(), resolve()]);

    await expect(new ClaudeTicketCloser(deps(runner)).closeWontDo(ticket, comment, signal)).rejects.toThrow(
      "PLAT-482 landed in *DONE* with resolution Done, not Won't Do.",
    );
  });

  it("rejects with Jira's words when the ticket was not closed", async () => {
    const { runner } = scriptedRun(
      { closed: false, status: 'In Progress', resolution: null, error: 'No transition to Won’t Do.' },
      [post()],
    );

    await expect(new ClaudeTicketCloser(deps(runner)).closeWontDo(ticket, comment, signal)).rejects.toThrow(
      'No transition to Won’t Do.',
    );
  });

  it('rejects when Claude says it closed the ticket but never moved it', async () => {
    const { runner } = scriptedRun(done, [post()]);

    await expect(new ClaudeTicketCloser(deps(runner)).closeWontDo(ticket, comment, signal)).rejects.toThrow(
      'Claude said it closed PLAT-482, but it was not moved to Won’t Do.',
    );
  });
});
