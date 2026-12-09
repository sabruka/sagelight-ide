import { describe, expect, it } from 'vitest';
import type { ClaudeRunner, StructuredQuery } from '../../domain/ports';
import { JIRA_COMMENT, JIRA_READ, JIRA_TRANSITION } from './claude-ticket-closer';
import { DEFAULT_STATUS_TRANSLATIONS } from '@shared/statuses';
import { ClaudeTicketMover } from './claude-ticket-mover';
import { deps } from './testing';

const ticket = { key: 'PLAT-482', site: 'acme.atlassian.net', title: 'Debounce the search box' };
const signal = new AbortController().signal;
const IN_REVIEW = 'In Review';
const done = { moved: true, status: IN_REVIEW, error: null };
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
    const { runner } = scriptedRun({ moved: false, status: null, error: 'No transition to In Review; try In QA.' });

    await expect(
      new ClaudeTicketMover(deps(runner, undefined, plain)).moveTicket(ticket, 'in-review', signal),
    ).rejects.toThrow('No transition to In Review; try In QA.');
  });

  it('rejects when Claude says it moved the ticket but never made the move, or it landed elsewhere', async () => {
    const claimed = scriptedRun(done);
    await expect(
      new ClaudeTicketMover(deps(claimed.runner, undefined, plain)).moveTicket(ticket, 'in-review', signal),
    ).rejects.toThrow('it was not moved to In Review');

    const elsewhere = scriptedRun({ moved: true, status: 'In QA', error: null }, [move()]);
    await expect(
      new ClaudeTicketMover(deps(elsewhere.runner, undefined, plain)).moveTicket(ticket, 'in-review', signal),
    ).rejects.toThrow('PLAT-482 landed in In QA, not In Review.');
  });

  it('with translations, lists the transitions first and accepts any name the board may use, exactly as written', async () => {
    const settings = { statusTranslations: { ...DEFAULT_STATUS_TRANSLATIONS, 'in-qa': ['QA', 'Testing'] } };
    const { runner, queries, verdicts } = scriptedRun({ moved: true, status: 'Testing', error: null }, [
      move({ targetStatus: { name: 'testing' } }),
      move({ targetStatus: { name: 'Testing' } }),
    ]);

    await new ClaudeTicketMover(deps(runner, undefined, settings)).moveTicket(ticket, 'in-qa', signal);

    expect(verdicts).toEqual([false, true]);
    expect(queries[0]?.prompt).toContain('to In QA.');
    expect(queries[0]?.prompt).toContain('This board may call that status "In QA" or "QA" or "Testing". First list');
  });
});
