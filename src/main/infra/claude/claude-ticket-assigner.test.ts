import { describe, expect, it } from 'vitest';
import type { ClaudeRunner, StructuredQuery } from '../../domain/ports';
import { JIRA_COMMENT, JIRA_READ, JIRA_TRANSITION } from './claude-ticket-closer';
import { ClaudeTicketAssigner } from './claude-ticket-assigner';
import { JIRA_EDIT } from './claude-ticket-mover';
import { deps } from './testing';

const ticket = { key: 'PLAT-482', site: 'acme.atlassian.net', title: 'Debounce the search box' };
const signal = new AbortController().signal;
const ana = { accountId: 'acct-ana', displayName: 'Ana Ortiz' };
const assigned = { assigned: true, error: null };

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

const edit = (input: Record<string, unknown> = {}): [string, Record<string, unknown>] => [
  JIRA_EDIT,
  {
    cloudId: 'acme.atlassian.net',
    issueIdOrKey: 'PLAT-482',
    fields: { assignee: { accountId: 'acct-ana' } },
    ...input,
  },
];
const unassign = (input: Record<string, unknown> = {}) => edit({ fields: { assignee: null }, ...input });

describe('ClaudeTicketAssigner', () => {
  it('asks the ticket-mover agent, with only the edit, to assign the ticket to that person', async () => {
    const { runner, queries } = scriptedRun(assigned, [edit()]);

    await new ClaudeTicketAssigner(deps(runner)).assignTicket(ticket, ana, signal);

    expect(queries[0]).toMatchObject({
      systemPrompt: 'ticket-mover system prompt',
      model: 'fetch-model',
      allowedTools: [JIRA_EDIT],
    });
    expect(queries[0]?.prompt).toContain('PLAT-482');
    expect(queries[0]?.prompt).toContain('to Ana Ortiz');
    expect(queries[0]?.prompt).toContain('fields {"assignee": {"accountId": "acct-ana"}}');
  });

  it('lets through one assignment to that person on that ticket, and refuses the rest', async () => {
    const { runner, verdicts } = scriptedRun(assigned, [
      edit({ fields: { assignee: { accountId: 'acct-sam' } } }),
      unassign(),
      edit({ fields: { assignee: { accountId: 'acct-ana', displayName: 'Ana Ortiz' } } }),
      edit({ fields: { assignee: { accountId: 'acct-ana' }, labels: ['x'] } }),
      edit({ issueIdOrKey: 'PLAT-483' }),
      edit({ cloudId: 'other.atlassian.net' }),
      edit({ rankBeforeIssue: 'PLAT-1' }),
      [JIRA_TRANSITION, { cloudId: 'acme.atlassian.net', issueIdOrKey: 'PLAT-482', targetStatus: { name: 'Done' } }],
      [JIRA_COMMENT, { cloudId: 'acme.atlassian.net', issueIdOrKey: 'PLAT-482', commentBody: 'hi' }],
      [JIRA_READ, { name: 'getJiraIssue', cloudId: 'acme.atlassian.net', inputs: { issueIdOrKey: 'PLAT-482' } }],
      edit(),
      edit(),
    ]);

    await new ClaudeTicketAssigner(deps(runner)).assignTicket(ticket, ana, signal);

    expect(verdicts).toEqual([false, false, false, false, false, false, false, false, false, false, true, false]);
  });

  it('for Unassigned, lets through one edit clearing the assignee, and refuses the rest', async () => {
    const { runner, queries, verdicts } = scriptedRun(assigned, [
      edit(),
      unassign({ fields: { assignee: { accountId: null } } }),
      unassign({ fields: { assignee: null, labels: ['x'] } }),
      unassign({ fields: {} }),
      unassign({ issueIdOrKey: 'PLAT-483' }),
      unassign(),
      unassign(),
    ]);

    await new ClaudeTicketAssigner(deps(runner)).assignTicket(ticket, null, signal);

    expect(verdicts).toEqual([false, false, false, false, false, true, false]);
    expect(queries[0]?.prompt).toContain('Unassign the Jira ticket PLAT-482');
    expect(queries[0]?.prompt).toContain('fields {"assignee": null}');
    // A cleared assignee is the change asked for: the flag must not read as "is someone assigned?".
    expect(queries[0]?.prompt).toContain('Then report whether the assignment went through.');
    expect(queries[0]?.prompt).not.toContain('whether it was assigned');
    expect(JSON.stringify(queries[0]?.schema)).toContain(
      'True once Jira made the change asked for, including setting the assignee to nobody when asked to unassign it',
    );
  });

  it("rejects with Jira's error when the assignment did not go through", async () => {
    const { runner } = scriptedRun({ assigned: false, error: 'User cannot be assigned.' }, [edit()]);
    await expect(new ClaudeTicketAssigner(deps(runner)).assignTicket(ticket, ana, signal)).rejects.toThrow(
      'User cannot be assigned.',
    );

    const silent = scriptedRun({ assigned: false, error: null });
    await expect(new ClaudeTicketAssigner(deps(silent.runner)).assignTicket(ticket, null, signal)).rejects.toThrow(
      'Jira did not unassign PLAT-482.',
    );
  });

  it('rejects when Claude says it assigned the ticket but the gate saw no edit', async () => {
    const claimed = scriptedRun(assigned);
    await expect(new ClaudeTicketAssigner(deps(claimed.runner)).assignTicket(ticket, ana, signal)).rejects.toThrow(
      'Claude said it assigned PLAT-482 to Ana Ortiz, but it was not assigned.',
    );

    const unclaimed = scriptedRun(assigned, [edit()]);
    await expect(new ClaudeTicketAssigner(deps(unclaimed.runner)).assignTicket(ticket, null, signal)).rejects.toThrow(
      'Claude said it unassigned PLAT-482, but it was not unassigned.',
    );
  });
});
