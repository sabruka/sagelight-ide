import { describe, expect, it } from 'vitest';
import type { ClaudeRunner, StructuredQuery } from '../../domain/ports';
import { JIRA_COMMENT, JIRA_READ, JIRA_TRANSITION } from './claude-ticket-closer';
import { DEFAULT_STATUS_TRANSLATIONS } from '@shared/statuses';
import { ClaudeTicketMover, JIRA_EDIT } from './claude-ticket-mover';
import { deps } from './testing';

const ticket = { key: 'PLAT-482', site: 'acme.atlassian.net', title: 'Debounce the search box' };
const signal = new AbortController().signal;
const IN_REVIEW = 'In Review';
const done = { moved: true, status: IN_REVIEW, error: null, assigned: null };
/** No translation for In Review, so the run moves straight to it. */
const plain = { statusTranslations: { ...DEFAULT_STATUS_TRANSLATIONS, 'in-review': [] } };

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

const move = (input: Record<string, unknown> = {}): [string, Record<string, unknown>] => [
  JIRA_TRANSITION,
  { cloudId: 'acme.atlassian.net', issueIdOrKey: 'PLAT-482', targetStatus: { name: IN_REVIEW }, ...input },
];
const list = (input: Record<string, unknown> = {}): [string, Record<string, unknown>] => [
  JIRA_READ,
  { name: 'listJiraIssueTransitions', cloudId: 'acme.atlassian.net', inputs: { issueIdOrKey: 'PLAT-482' }, ...input },
];

describe('ClaudeTicketMover', () => {
  it('asks the ticket-mover agent, with only the transition and its listing, to move the ticket to In Review', async () => {
    const { runner, queries } = scriptedRun(done, [move()]);

    await new ClaudeTicketMover(deps(runner, undefined, plain)).moveTicket(ticket, 'in-review', signal);

    expect(queries[0]).toMatchObject({
      systemPrompt: 'ticket-mover system prompt',
      model: 'fetch-model',
      allowedTools: [JIRA_READ, JIRA_TRANSITION],
      maxTurns: 6,
    });
    expect(queries[0]?.prompt).toContain('PLAT-482');
    expect(queries[0]?.prompt).toContain('targetStatus {"name": "In Review"}');
  });

  it('lets through listing that ticket’s transitions and one move to In Review on it, and refuses the rest', async () => {
    const { runner, verdicts } = scriptedRun(done, [
      list(),
      list({ inputs: { issueIdOrKey: 'PLAT-483' } }),
      list({ name: 'getJiraIssue' }),
      move({ targetStatus: { name: 'Done' } }),
      move({ issueIdOrKey: 'PLAT-483' }),
      move({ cloudId: 'other.atlassian.net' }),
      move({ fields: [{ name: 'Resolution', value: 'Done' }] }),
      move({ transition: { id: '31' }, targetStatus: undefined }),
      [JIRA_COMMENT, { cloudId: 'acme.atlassian.net', issueIdOrKey: 'PLAT-482', commentBody: 'hi' }],
      move(),
      move(),
    ]);

    await new ClaudeTicketMover(deps(runner, undefined, plain)).moveTicket(ticket, 'in-review', signal);

    expect(verdicts).toEqual([true, false, false, false, false, false, false, false, false, true, false]);
  });

  it("rejects with Jira's error when the ticket could not move", async () => {
    const { runner } = scriptedRun({
      moved: false,
      status: null,
      error: 'No transition to In Review; try In QA.',
      assigned: null,
    });

    await expect(
      new ClaudeTicketMover(deps(runner, undefined, plain)).moveTicket(ticket, 'in-review', signal),
    ).rejects.toThrow('No transition to In Review; try In QA.');
  });

  it('rejects when Claude says it moved the ticket but never made the move, or it landed elsewhere', async () => {
    const claimed = scriptedRun(done);
    await expect(
      new ClaudeTicketMover(deps(claimed.runner, undefined, plain)).moveTicket(ticket, 'in-review', signal),
    ).rejects.toThrow('it was not moved to In Review');

    const elsewhere = scriptedRun({ moved: true, status: 'In QA', error: null, assigned: null }, [move()]);
    await expect(
      new ClaudeTicketMover(deps(elsewhere.runner, undefined, plain)).moveTicket(ticket, 'in-review', signal),
    ).rejects.toThrow('PLAT-482 landed in In QA, not In Review.');
  });

  it('with translations, lists the transitions first and accepts any name the board may use, exactly as written', async () => {
    const settings = { statusTranslations: { ...DEFAULT_STATUS_TRANSLATIONS, 'in-qa': ['QA', 'Testing'] } };
    const { runner, queries, verdicts } = scriptedRun({ moved: true, status: 'Testing', error: null, assigned: null }, [
      move({ targetStatus: { name: 'testing' } }),
      move({ targetStatus: { name: 'Testing' } }),
    ]);

    await new ClaudeTicketMover(deps(runner, undefined, settings)).moveTicket(ticket, 'in-qa', signal);

    expect(verdicts).toEqual([false, true]);
    expect(queries[0]?.prompt).toContain('to In QA.');
    expect(queries[0]?.prompt).toContain('This board may call that status "In QA" or "QA" or "Testing". First list');
  });

  it("moving to Done gates on Done's names, and refuses the transition to any other status", async () => {
    const { runner, queries, verdicts } = scriptedRun({ moved: true, status: 'Done', error: null, assigned: null }, [
      move({ targetStatus: { name: 'In QA' } }),
      move({ targetStatus: { name: 'Closed' } }),
      move({ targetStatus: { name: 'Done' } }),
    ]);

    await new ClaudeTicketMover(deps(runner)).moveTicket(ticket, 'done', signal);

    expect(verdicts).toEqual([false, true, false]);
    expect(queries[0]?.prompt).toContain('to Done.');
  });

  describe('Move to In QA and Assign', () => {
    const ana = { accountId: 'acct-ana', displayName: 'Ana Ortiz' };
    const toQa = (input: Record<string, unknown> = {}) => move({ targetStatus: { name: 'In QA' }, ...input });
    const assign = (input: Record<string, unknown> = {}): [string, Record<string, unknown>] => [
      JIRA_EDIT,
      {
        cloudId: 'acme.atlassian.net',
        issueIdOrKey: 'PLAT-482',
        fields: { assignee: { accountId: 'acct-ana' } },
        ...input,
      },
    ];
    const qaOnly = { statusTranslations: { ...DEFAULT_STATUS_TRANSLATIONS, 'in-qa': [] } };
    const assignedAnswer = { moved: true, status: 'In QA', error: null, assigned: true };

    it('lets through one assignment to that person, only after the move, and nothing else on the ticket', async () => {
      const { runner, queries, verdicts } = scriptedRun(assignedAnswer, [
        assign(),
        toQa(),
        assign({ fields: { assignee: { accountId: 'acct-sam' } } }),
        assign({ fields: { assignee: { accountId: 'acct-ana' }, labels: ['x'] } }),
        assign({ issueIdOrKey: 'PLAT-483' }),
        assign({ rankBeforeIssue: 'PLAT-1' }),
        assign(),
        assign(),
      ]);

      await new ClaudeTicketMover(deps(runner, undefined, qaOnly)).moveTicket(ticket, 'in-qa', signal, ana);

      expect(verdicts).toEqual([false, true, false, false, false, false, true, false]);
      expect(queries[0]?.allowedTools).toEqual([JIRA_READ, JIRA_TRANSITION, JIRA_EDIT]);
      expect(queries[0]?.prompt).toContain('assign it to Ana Ortiz');
      expect(queries[0]?.prompt).toContain('{"assignee": {"accountId": "acct-ana"}}');
    });

    it('rejects, saying it moved, when the assignment did not go through', async () => {
      const refused = scriptedRun(
        { moved: true, status: 'In QA', error: 'User cannot be assigned.', assigned: false },
        [toQa(), assign()],
      );
      await expect(
        new ClaudeTicketMover(deps(refused.runner, undefined, qaOnly)).moveTicket(ticket, 'in-qa', signal, ana),
      ).rejects.toThrow('Moved PLAT-482 to In QA, but could not assign it to Ana Ortiz: User cannot be assigned.');

      const claimed = scriptedRun(assignedAnswer, [toQa()]);
      await expect(
        new ClaudeTicketMover(deps(claimed.runner, undefined, qaOnly)).moveTicket(ticket, 'in-qa', signal, ana),
      ).rejects.toThrow('could not assign it to Ana Ortiz.');
    });

    it('assigned to Unassigned, lets through one edit clearing the assignee, only after the move', async () => {
      const unassign = (input: Record<string, unknown> = {}) => assign({ fields: { assignee: null }, ...input });
      const { runner, queries, verdicts } = scriptedRun(assignedAnswer, [
        unassign(),
        toQa(),
        assign(),
        unassign({ fields: { assignee: { accountId: null } } }),
        unassign({ fields: { assignee: null, labels: ['x'] } }),
        unassign({ issueIdOrKey: 'PLAT-483' }),
        unassign({ cloudId: 'other.atlassian.net' }),
        unassign(),
        unassign(),
      ]);

      await new ClaudeTicketMover(deps(runner, undefined, qaOnly)).moveTicket(ticket, 'in-qa', signal, null);

      expect(verdicts).toEqual([false, true, false, false, false, false, false, true, false]);
      expect(queries[0]?.allowedTools).toEqual([JIRA_READ, JIRA_TRANSITION, JIRA_EDIT]);
      expect(queries[0]?.prompt).toContain('unassign it');
      expect(queries[0]?.prompt).toContain('fields {"assignee": null}');
      // A cleared assignee is the change asked for: the flag must not read as "is someone assigned?".
      expect(queries[0]?.prompt).toContain('and whether the assignment went through.');
      expect(queries[0]?.prompt).not.toContain('whether it was assigned');
      expect(JSON.stringify(queries[0]?.schema)).toContain(
        'When asked to assign or unassign it: true once Jira made that change, including setting the assignee to nobody; else null',
      );
    });

    it('rejects, saying it moved, when the unassignment did not go through', async () => {
      const claimed = scriptedRun(assignedAnswer, [toQa()]);
      await expect(
        new ClaudeTicketMover(deps(claimed.runner, undefined, qaOnly)).moveTicket(ticket, 'in-qa', signal, null),
      ).rejects.toThrow('Moved PLAT-482 to In QA, but could not unassign it.');
    });

    it('offers no assignment without an assignee', async () => {
      const { runner, queries, verdicts } = scriptedRun({ ...assignedAnswer, assigned: null }, [toQa(), assign()]);
      await new ClaudeTicketMover(deps(runner, undefined, qaOnly)).moveTicket(ticket, 'in-qa', signal);
      expect(verdicts).toEqual([true, false]);
      expect(queries[0]?.allowedTools).toEqual([JIRA_READ, JIRA_TRANSITION]);
    });
  });
});
