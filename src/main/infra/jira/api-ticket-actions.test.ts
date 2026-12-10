import { describe, expect, it } from 'vitest';
import type { SprintPerson } from '@shared/domain';
import { DEFAULT_STATUS_TRANSLATIONS, type StatusTranslations } from '@shared/statuses';
import type { TicketActions } from '../../domain/ports';
import type { Ticket } from '../../domain/tickets';
import { sprintBoardJql } from '../claude/claude-sprint-people';
import { WONT_DO } from '../claude/claude-ticket-closer';
import { ApiTicketActions } from './api-ticket-actions';
import { JiraRejected, JiraUnavailable, type JiraRawIssue, type JiraTransition } from './jira-api';
import { JiraFallbacks } from './jira-fallbacks';

const ticket: Ticket = { key: 'GG-1', site: 'acme.atlassian.net', title: 'Fix it' };
const ana: SprintPerson = { accountId: 'acct-ana', displayName: 'Ana Ortiz' };
const signal = new AbortController().signal;

const to = (id: string, name: string, extra: Partial<JiraTransition> = {}): JiraTransition => ({
  id,
  name: `To ${name}`,
  to: { name, category: /done|won't do/i.test(name) ? 'done' : 'indeterminate' },
  resolutions: [],
  ...extra,
});

interface Opts {
  configured?: boolean;
  transitions?: JiraTransition[] | Error;
  transition?: Error;
  assign?: Error;
  comment?: Error;
  search?: JiraRawIssue[] | Error;
  translations?: Partial<StatusTranslations>;
}

function setup(opts: Opts = {}) {
  const calls: unknown[][] = [];
  const fallbackCalls: unknown[][] = [];
  const fallbackReasons: string[] = [];
  let succeeded = 0;
  const api = {
    configured: () => opts.configured ?? true,
    handles: (url: string) => url === 'https://acme.atlassian.net',
    transitions: async (...args: unknown[]) => {
      calls.push(['transitions', ...args]);
      if (opts.transitions instanceof Error) throw opts.transitions;
      return opts.transitions ?? [];
    },
    transition: async (...args: unknown[]) => {
      calls.push(['transition', ...args]);
      if (opts.transition) throw opts.transition;
    },
    assign: async (...args: unknown[]) => {
      calls.push(['assign', ...args]);
      if (opts.assign) throw opts.assign;
    },
    comment: async (...args: unknown[]) => {
      calls.push(['comment', ...args]);
      if (opts.comment) throw opts.comment;
    },
    search: async (...args: unknown[]) => {
      calls.push(['search', ...args]);
      if (opts.search instanceof Error) throw opts.search;
      return opts.search ?? [];
    },
  };
  const board: SprintPerson[] = [{ accountId: 'acct-claude', displayName: 'From Claude' }];
  const fallback: Omit<TicketActions, 'stepTicket'> = {
    moveTicket: async (...args) => void fallbackCalls.push(['moveTicket', ...args]),
    closeWontDo: async (...args) => void fallbackCalls.push(['closeWontDo', ...args]),
    assignTicket: async (...args) => void fallbackCalls.push(['assignTicket', ...args]),
    sprintPeople: async (...args) => {
      fallbackCalls.push(['sprintPeople', ...args]);
      return board;
    },
  };
  const fallbacks = new JiraFallbacks(() => undefined);
  fallbacks.record = (reason: string) => void fallbackReasons.push(reason);
  fallbacks.succeeded = () => void succeeded++;
  const actions = new ApiTicketActions({
    api: api as never,
    fallback,
    fallbacks,
    translations: () => ({ ...DEFAULT_STATUS_TRANSLATIONS, ...opts.translations }),
  });
  return { actions, calls, fallbackCalls, fallbackReasons, board, succeeded: () => succeeded };
}

describe('ApiTicketActions.stepTicket', () => {
  it('moves one step through the transition whose target is that step, by its name or a translation', async () => {
    const t = setup({
      transitions: [to('11', 'Backlog'), to('21', 'Selected for Development'), to('31', 'In Development')],
    });
    await t.actions.stepTicket(ticket, 'in-progress', signal);
    expect(t.calls).toEqual([
      ['transitions', 'GG-1', signal],
      ['transition', 'GG-1', '31', signal],
    ]);
    expect(t.succeeded()).toBe(1);
  });

  it('moves back a step the same way', async () => {
    const t = setup({ transitions: [to('11', 'Backlog'), to('31', 'In Development')] });
    await t.actions.stepTicket(ticket, 'to-do', signal);
    expect(t.calls.at(-1)).toEqual(['transition', 'GG-1', '11', signal]);
  });

  it("says where the ticket can go when Jira's workflow has no transition to that step", async () => {
    const t = setup({ transitions: [to('11', 'Backlog'), to('41', 'Done')] });
    await expect(t.actions.stepTicket(ticket, 'selected', signal)).rejects.toThrow(
      new JiraRejected('GG-1 cannot move to Selected for Development from here. It can move to: Backlog, Done.', null),
    );
    expect(t.calls).toEqual([['transitions', 'GG-1', signal]]);
  });

  it('never hands a step to Claude: refused without the API, reported when Jira is unavailable', async () => {
    const off = setup({ configured: false });
    await expect(off.actions.stepTicket(ticket, 'selected', signal)).rejects.toThrow(
      'Moving GG-1 to Selected for Development requires Jira API setup (Settings → Jira).',
    );
    const other = setup();
    await expect(
      other.actions.stepTicket({ ...ticket, site: 'other.atlassian.net' }, 'selected', signal),
    ).rejects.toThrow('requires Jira API setup');
    const down = setup({ transitions: new JiraUnavailable('Jira is not answering') });
    await expect(down.actions.stepTicket(ticket, 'selected', signal)).rejects.toThrow('Jira is not answering');
    for (const t of [off, other, down]) {
      expect(t.fallbackCalls).toEqual([]);
      expect(t.fallbackReasons).toEqual([]);
    }
  });
});

describe('ApiTicketActions.moveTicket', () => {
  it('moves through the transition whose target translates to In QA', async () => {
    const t = setup({
      translations: { 'in-qa': ['QA Ready'] },
      transitions: [to('21', 'Done'), to('31', 'QA Ready')],
    });
    await t.actions.moveTicket(ticket, 'in-qa', signal);
    expect(t.calls).toEqual([
      ['transitions', 'GG-1', signal],
      ['transition', 'GG-1', '31', signal],
    ]);
    expect(t.fallbackCalls).toEqual([]);
    expect(t.succeeded()).toBe(1);
  });

  it('moves to Done through the transition whose target translates to done', async () => {
    const t = setup({ transitions: [to('11', 'In Progress'), to('41', 'Closed')] });
    await t.actions.moveTicket(ticket, 'done', signal);
    expect(t.calls.at(-1)).toEqual(['transition', 'GG-1', '41', signal]);
    expect(t.fallbackCalls).toEqual([]);
  });

  it('picks Done over Cancelled with the default translations, whatever order Jira lists them in', async () => {
    const t = setup({ transitions: [to('51', 'Cancelled'), to('41', 'Done')] });
    await t.actions.moveTicket(ticket, 'done', signal);
    expect(t.calls.at(-1)).toEqual(['transition', 'GG-1', '41', signal]);
  });

  it('ranks the targets by Sagelight name first, then the translations in their listed order', async () => {
    const t = setup({
      translations: { 'in-qa': ['QA Ready', 'Testing'] },
      transitions: [to('61', 'Testing'), to('31', 'QA Ready'), to('21', 'Done')],
    });
    await t.actions.moveTicket(ticket, 'in-qa', signal);
    expect(t.calls.at(-1)).toEqual(['transition', 'GG-1', '31', signal]);

    const withLabel = setup({
      translations: { 'in-qa': ['QA Ready'] },
      transitions: [to('31', 'QA Ready'), to('32', 'in  qa')],
    });
    await withLabel.actions.moveTicket(ticket, 'in-qa', signal);
    expect(withLabel.calls.at(-1)).toEqual(['transition', 'GG-1', '32', signal]);
  });

  it('rejects when no transition leads to Done, naming where it can go', async () => {
    const t = setup({ transitions: [to('11', 'In Progress'), to('31', 'In QA')] });
    const error = await t.actions.moveTicket(ticket, 'done', signal).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JiraRejected);
    expect((error as Error).message).toBe('GG-1 cannot move to Done from here. It can move to: In Progress, In QA.');
  });

  it('rejects when no transition leads there, naming where it can go, without falling back', async () => {
    const t = setup({ transitions: [to('21', 'Done')] });
    const error = await t.actions.moveTicket(ticket, 'in-qa', signal).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JiraRejected);
    expect((error as Error).message).toBe('GG-1 cannot move to In QA from here. It can move to: Done.');
    expect(t.calls.map((c) => c[0])).toEqual(['transitions']);
    expect(t.fallbackCalls).toEqual([]);
    expect(t.fallbackReasons).toEqual([]);
  });

  it('falls back to Claude when the transitions list is unavailable', async () => {
    const t = setup({ transitions: new JiraUnavailable('Jira answered 503', 503) });
    await t.actions.moveTicket(ticket, 'in-qa', signal, ana);
    expect(t.fallbackCalls).toEqual([['moveTicket', ticket, 'in-qa', signal, ana]]);
    expect(t.fallbackReasons).toEqual(['Jira answered 503']);
    expect(t.calls.map((c) => c[0])).toEqual(['transitions']);
    expect(t.succeeded()).toBe(0);
  });

  it('does not fall back when Jira rejects the transitions list', async () => {
    const t = setup({ transitions: new JiraRejected('Issue does not exist', 404) });
    await expect(t.actions.moveTicket(ticket, 'in-qa', signal)).rejects.toThrow('Issue does not exist');
    expect(t.fallbackCalls).toEqual([]);
  });

  it('rethrows the caller abort instead of falling back', async () => {
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    const t = setup({ transitions: new JiraUnavailable('Could not reach Jira: aborted') });
    await expect(t.actions.moveTicket(ticket, 'in-qa', controller.signal)).rejects.toThrow('cancelled');
    expect(t.fallbackCalls).toEqual([]);
    expect(t.fallbackReasons).toEqual([]);
  });

  it('does not fall back when the move itself fails', async () => {
    const failure = new JiraUnavailable('Jira answered 503', 503);
    const t = setup({ transitions: [to('31', 'In QA')], transition: failure });
    await expect(t.actions.moveTicket(ticket, 'in-qa', signal, ana)).rejects.toBe(failure);
    expect(t.fallbackCalls).toEqual([]);
    expect(t.fallbackReasons).toEqual([]);
    expect(t.calls.map((c) => c[0])).toEqual(['transitions', 'transition']);
  });

  it('assigns after the move', async () => {
    const t = setup({ transitions: [to('31', 'In QA')] });
    await t.actions.moveTicket(ticket, 'in-qa', signal, ana);
    expect(t.calls).toEqual([
      ['transitions', 'GG-1', signal],
      ['transition', 'GG-1', '31', signal],
      ['assign', 'GG-1', 'acct-ana', signal],
    ]);
    expect(t.succeeded()).toBe(1);
  });

  it('says it moved but could not assign', async () => {
    const t = setup({ transitions: [to('31', 'In QA')], assign: new JiraUnavailable('Jira answered 500', 500) });
    await expect(t.actions.moveTicket(ticket, 'in-qa', signal, ana)).rejects.toThrow(
      'Moved GG-1 to In QA, but could not assign it to Ana Ortiz: Jira answered 500',
    );
    expect(t.fallbackCalls).toEqual([]);
    expect(t.fallbackReasons).toEqual([]);
    expect(t.succeeded()).toBe(0);
  });

  it('clears the assignee after the move when assigned to Unassigned', async () => {
    const t = setup({ transitions: [to('31', 'In QA')] });
    await t.actions.moveTicket(ticket, 'in-qa', signal, null);
    expect(t.calls).toEqual([
      ['transitions', 'GG-1', signal],
      ['transition', 'GG-1', '31', signal],
      ['assign', 'GG-1', null, signal],
    ]);
    expect(t.succeeded()).toBe(1);
  });

  it('says it moved but could not unassign', async () => {
    const t = setup({ transitions: [to('31', 'In QA')], assign: new JiraRejected('Jira answered 400', 400) });
    await expect(t.actions.moveTicket(ticket, 'in-qa', signal, null)).rejects.toThrow(
      'Moved GG-1 to In QA, but could not unassign it: Jira answered 400',
    );
    expect(t.fallbackCalls).toEqual([]);
    expect(t.succeeded()).toBe(0);
  });
});

describe('ApiTicketActions.assignTicket', () => {
  it('reads the ticket, then assigns through one assignee write', async () => {
    const t = setup({ transitions: [to('31', 'In QA')] });
    await t.actions.assignTicket(ticket, ana, signal);
    expect(t.calls).toEqual([
      ['transitions', 'GG-1', signal],
      ['assign', 'GG-1', 'acct-ana', signal],
    ]);
    expect(t.fallbackCalls).toEqual([]);
    expect(t.succeeded()).toBe(1);
  });

  it('unassigns with a null accountId', async () => {
    const t = setup();
    await t.actions.assignTicket(ticket, null, signal);
    expect(t.calls).toEqual([
      ['transitions', 'GG-1', signal],
      ['assign', 'GG-1', null, signal],
    ]);
    expect(t.succeeded()).toBe(1);
  });

  it('falls back to Claude, and records why, when the read before the write finds Jira unavailable', async () => {
    const t = setup({ transitions: new JiraUnavailable('Jira answered 401', 401) });
    await t.actions.assignTicket(ticket, ana, signal);
    await t.actions.assignTicket(ticket, null, signal);
    expect(t.calls.map((c) => c[0])).toEqual(['transitions', 'transitions']);
    expect(t.fallbackCalls).toEqual([
      ['assignTicket', ticket, ana, signal],
      ['assignTicket', ticket, null, signal],
    ]);
    expect(t.fallbackReasons).toEqual(['Jira answered 401', 'Jira answered 401']);
    expect(t.succeeded()).toBe(0);
  });

  it('does not fall back when Jira rejects the read', async () => {
    const failure = new JiraRejected('Issue does not exist', 404);
    const t = setup({ transitions: failure });
    await expect(t.actions.assignTicket(ticket, ana, signal)).rejects.toBe(failure);
    expect(t.calls.map((c) => c[0])).toEqual(['transitions']);
    expect(t.fallbackCalls).toEqual([]);
    expect(t.fallbackReasons).toEqual([]);
  });

  it('rethrows the caller abort on the read instead of falling back', async () => {
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    const t = setup({ transitions: new JiraUnavailable('Could not reach Jira: aborted') });
    await expect(t.actions.assignTicket(ticket, ana, controller.signal)).rejects.toThrow('cancelled');
    expect(t.calls.map((c) => c[0])).toEqual(['transitions']);
    expect(t.fallbackCalls).toEqual([]);
    expect(t.fallbackReasons).toEqual([]);
  });

  it('does not fall back when the assignment itself, the first write, finds Jira unavailable', async () => {
    const failure = new JiraUnavailable('Jira answered 503', 503);
    const t = setup({ assign: failure });
    await expect(t.actions.assignTicket(ticket, ana, signal)).rejects.toBe(failure);
    expect(t.calls.map((c) => c[0])).toEqual(['transitions', 'assign']);
    expect(t.fallbackCalls).toEqual([]);
    expect(t.fallbackReasons).toEqual([]);
    expect(t.succeeded()).toBe(0);
  });

  it("passes Jira's refusal of the assignment on unchanged", async () => {
    const failure = new JiraRejected('User cannot be assigned', 400);
    const t = setup({ assign: failure });
    await expect(t.actions.assignTicket(ticket, null, signal)).rejects.toBe(failure);
    expect(t.fallbackCalls).toEqual([]);
    expect(t.fallbackReasons).toEqual([]);
  });
});

describe('ApiTicketActions.closeWontDo', () => {
  it("closes through a Won't Do status after commenting", async () => {
    const t = setup({ transitions: [to('21', 'Done'), to('61', WONT_DO)] });
    await t.actions.closeWontDo(ticket, 'Not needed.', signal);
    expect(t.calls).toEqual([
      ['transitions', 'GG-1', signal],
      ['comment', 'GG-1', 'Not needed.', signal],
      ['transition', 'GG-1', '61', signal],
    ]);
    expect(t.fallbackCalls).toEqual([]);
    expect(t.succeeded()).toBe(1);
  });

  it("also accepts a translated Won't Do status", async () => {
    const t = setup({
      translations: { 'wont-do': ['Abandoned'] },
      transitions: [to('21', 'Done'), to('71', 'Abandoned')],
    });
    await t.actions.closeWontDo(ticket, 'Not needed.', signal);
    expect(t.calls.at(-1)).toEqual(['transition', 'GG-1', '71', signal]);
  });

  it("prefers a Won't Do status over the done transition with the Won't Do resolution", async () => {
    const t = setup({
      transitions: [to('41', 'Done', { resolutions: ['Done', WONT_DO] }), to('61', WONT_DO)],
    });
    await t.actions.closeWontDo(ticket, 'Not needed.', signal);
    expect(t.calls.at(-1)).toEqual(['transition', 'GG-1', '61', signal]);
  });

  it("closes CROW tickets through the done transition with the Won't Do resolution", async () => {
    const t = setup({
      transitions: [to('11', 'In Progress'), to('41', 'Done', { resolutions: ['Done', WONT_DO] })],
    });
    await t.actions.closeWontDo(ticket, 'Not needed.', signal);
    expect(t.calls).toEqual([
      ['transitions', 'GG-1', signal],
      ['comment', 'GG-1', 'Not needed.', signal],
      ['transition', 'GG-1', '41', signal, "Won't Do"],
    ]);
  });

  it('rejects before any write when neither way exists', async () => {
    const t = setup({ transitions: [to('11', 'In Progress'), to('21', 'Done', { resolutions: ['Done'] })] });
    const error = await t.actions.closeWontDo(ticket, 'Not needed.', signal).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JiraRejected);
    expect((error as Error).message).toBe("GG-1 has no way to Won't Do: it can move to In Progress, Done.");
    expect(t.calls.map((c) => c[0])).toEqual(['transitions']);
    expect(t.fallbackCalls).toEqual([]);
  });

  it('falls back to Claude when the transitions list is unavailable', async () => {
    const t = setup({ transitions: new JiraUnavailable('Jira answered 429', 429) });
    await t.actions.closeWontDo(ticket, 'Not needed.', signal);
    expect(t.fallbackCalls).toEqual([['closeWontDo', ticket, 'Not needed.', signal]]);
    expect(t.fallbackReasons).toEqual(['Jira answered 429']);
  });

  it('does not fall back when the comment fails', async () => {
    const failure = new JiraUnavailable('Jira answered 503', 503);
    const t = setup({ transitions: [to('61', WONT_DO)], comment: failure });
    await expect(t.actions.closeWontDo(ticket, 'Not needed.', signal)).rejects.toBe(failure);
    expect(t.calls.map((c) => c[0])).toEqual(['transitions', 'comment']);
    expect(t.fallbackCalls).toEqual([]);
  });

  it('says it commented but could not move', async () => {
    const t = setup({ transitions: [to('61', WONT_DO)], transition: new JiraUnavailable('Jira answered 502', 502) });
    await expect(t.actions.closeWontDo(ticket, 'Not needed.', signal)).rejects.toThrow(
      "Commented on GG-1, but could not move it to Won't Do: Jira answered 502",
    );
    expect(t.fallbackCalls).toEqual([]);
    expect(t.fallbackReasons).toEqual([]);
  });
});

describe('ApiTicketActions.sprintPeople', () => {
  const issue = (key: string, assignee: SprintPerson | null): JiraRawIssue => ({ key, fields: { assignee } });

  it('reads the sprint board through one search, deduped and sorted by name', async () => {
    const sam = { accountId: 'acct-sam', displayName: 'Sam Quinn' };
    const t = setup({ search: [issue('GG-2', sam), issue('GG-3', ana), issue('GG-4', sam), issue('GG-5', null)] });
    expect(await t.actions.sprintPeople(ticket, 'GG 42', signal)).toEqual([ana, sam]);
    expect(t.calls).toEqual([['search', sprintBoardJql(ticket, 'GG 42'), ['assignee'], signal]]);
    expect(t.fallbackCalls).toEqual([]);
    expect(t.succeeded()).toBe(1);
  });

  it('falls back for sprint people when search is unavailable', async () => {
    const t = setup({ search: new JiraUnavailable('Jira answered 401', 401) });
    expect(await t.actions.sprintPeople(ticket, null, signal)).toBe(t.board);
    expect(t.fallbackCalls).toEqual([['sprintPeople', ticket, null, signal]]);
    expect(t.fallbackReasons).toEqual(['Jira answered 401']);
  });

  it('does not fall back when Jira rejects the search', async () => {
    const t = setup({ search: new JiraRejected('The JQL is invalid', 400) });
    await expect(t.actions.sprintPeople(ticket, null, signal)).rejects.toThrow('The JQL is invalid');
    expect(t.fallbackCalls).toEqual([]);
  });
});

describe('ApiTicketActions on tickets the API does not handle', () => {
  it('delegates everything for a ticket on another site, or with the API unconfigured', async () => {
    const elsewhere: Ticket = { ...ticket, site: 'other.atlassian.net' };
    for (const [t, which] of [
      [setup({ transitions: [to('31', 'In QA')] }), elsewhere],
      [setup({ configured: false, transitions: [to('31', 'In QA')] }), ticket],
    ] as const) {
      await t.actions.moveTicket(which, 'in-qa', signal, ana);
      await t.actions.closeWontDo(which, 'Not needed.', signal);
      expect(await t.actions.sprintPeople(which, 'GG 42', signal)).toBe(t.board);
      await t.actions.assignTicket(which, ana, signal);
      await t.actions.assignTicket(which, null, signal);
      expect(t.calls).toEqual([]);
      expect(t.fallbackCalls).toEqual([
        ['moveTicket', which, 'in-qa', signal, ana],
        ['closeWontDo', which, 'Not needed.', signal],
        ['sprintPeople', which, 'GG 42', signal],
        ['assignTicket', which, ana, signal],
        ['assignTicket', which, null, signal],
      ]);
      expect(t.fallbackReasons).toEqual([]);
    }
  });
});
