import { describe, expect, it } from 'vitest';
import type { IntakeEntry } from '@shared/domain';
import { makeItem } from '../../domain/testing/items';
import { ClaudeIntakeAssistant } from './claude-intake-assistant';
import { deps, fakeRunner } from './testing';

const signal = new AbortController().signal;

const jiraAdd = {
  kind: 'jira',
  key: 'PLAT-77',
  title: 'Invented: the export times out',
  summary: 'Exports over 10k rows time out.',
  url: 'https://example.atlassian.net/browse/PLAT-77',
  status: 'In Progress',
  assignedTo: null,
  unassigned: false,
};
const slackAdd = {
  kind: 'slack',
  channelId: 'C0INVENTED2',
  ts: '1765000100.000200',
  threadTs: '1765000000.000100',
  channelName: '#invented-eng',
  sender: 'Lee',
  ask: 'Can you look at the flaky checkout test?',
  url: 'https://invented.slack.com/archives/C0INVENTED2/p1765000100000200',
};

const inIntake: IntakeEntry = {
  item: makeItem('jira', 'PLAT-1', { title: 'Invented: login times out' }),
  ranking: { rank: 1, score: 80, horizon: 'short', rationale: '' },
  visibility: { state: 'active' },
  feedback: [],
  changedSincePark: false,
  addedAt: null,
};

describe('ClaudeIntakeAssistant', () => {
  it('answers, and builds the Jira and Slack items it adds the way the scouts do', async () => {
    const runner = fakeRunner({ answer: 'Found two.', add: [jiraAdd, slackAdd] });

    const result = await new ClaudeIntakeAssistant(deps(runner)).ask('What is waiting on me?', [inIntake], signal);

    expect(result.answer).toBe('Found two.');
    expect(result.dropped).toBe(0);
    expect(result.items).toMatchObject([
      {
        id: 'jira:PLAT-77',
        kind: 'jira',
        sourceId: 'jira',
        url: 'https://example.atlassian.net/browse/PLAT-77',
        workspaceKey: 'PLAT',
        metadata: { key: 'PLAT-77', status: 'In Progress' },
      },
      {
        id: 'slack:C0INVENTED2/1765000100.000200',
        kind: 'slack',
        title: 'Lee: Can you look at the flaky checkout test?',
        url: 'https://invented.slack.com/archives/C0INVENTED2/p1765000100000200?thread_ts=1765000000.000100&cid=C0INVENTED2',
        metadata: { channel: '#invented-eng', isDm: false },
      },
    ]);
    // An added ticket is not one Sagelight found ready to pick up.
    expect(result.items[0]?.metadata).toMatchObject({ assignment: 'assigned' });
  });

  it('keeps who holds an added ticket when it is someone other than the owner', async () => {
    const theirs = { ...jiraAdd, key: 'PLAT-78', url: 'https://example.atlassian.net/browse/PLAT-78' };
    const runner = fakeRunner({ answer: 'Added two.', add: [jiraAdd, { ...theirs, assignedTo: 'Dana Reyes' }] });

    const { items } = await new ClaudeIntakeAssistant(deps(runner)).ask('Add PLAT-77 and PLAT-78', [], signal);

    expect(items.map((item) => item.metadata.assignedTo)).toEqual([null, 'Dana Reyes']);
  });

  it('marks an added ticket nobody holds, apart from one the owner holds', async () => {
    const nobodys = {
      ...jiraAdd,
      key: 'PLAT-79',
      url: 'https://example.atlassian.net/browse/PLAT-79',
      unassigned: true,
    };
    const runner = fakeRunner({ answer: 'Added two.', add: [jiraAdd, nobodys] });

    const { items } = await new ClaudeIntakeAssistant(deps(runner)).ask('Add PLAT-77 and PLAT-79', [], signal);

    expect(items.map((item) => item.metadata.noAssignee)).toEqual([false, true]);
    expect(items.map((item) => item.metadata.assignment)).toEqual(['assigned', 'assigned']);
  });

  it('drops and counts adds that break the scouts’ id rules', async () => {
    const runner = fakeRunner({
      answer: 'Here.',
      add: [
        { ...jiraAdd, key: 'PLAT-1; rm' },
        { ...jiraAdd, url: 'https://evil.example/elsewhere' },
        { ...slackAdd, channelId: 'general' },
        { ...slackAdd, url: 'https://evil.example/archives/C0INVENTED2/p1' },
        { kind: 'github-pr', title: 'nope' },
        jiraAdd,
      ],
    });

    const result = await new ClaudeIntakeAssistant(deps(runner)).ask('Add things', [], signal);

    expect(result.items.map((item) => item.id)).toEqual(['jira:PLAT-77']);
    expect(result.dropped).toBe(5);
  });

  it('gives Claude the date, the current Intake and the question, read-only on the source model', async () => {
    const runner = fakeRunner({ answer: 'Nothing.', add: [] });

    await new ClaudeIntakeAssistant(deps(runner)).ask('Is PLAT-1 blocked?', [inIntake], signal);

    const query = runner.queries[0];
    expect(query).toMatchObject({
      systemPrompt: 'intake-assistant system prompt',
      allowedTools: ['mcp__fake__intake-assistant_search'],
      model: 'fetch-model',
      maxTurns: 30,
    });
    expect(query?.prompt).toContain('Today is 2026-12-07.');
    expect(query?.prompt).toContain('jira:PLAT-1 | jira | PLAT-1 | Invented: login times out | 1');
    expect(query?.prompt).toContain('Is PLAT-1 blocked?');
  });

  it('rejects, adding nothing, when the signal aborts', async () => {
    const controller = new AbortController();
    controller.abort(new Error('Stopped.'));
    const runner = fakeRunner({ answer: 'Found one.', add: [jiraAdd] });

    await expect(new ClaudeIntakeAssistant(deps(runner)).ask('Add it', [], controller.signal)).rejects.toThrow(
      'Stopped.',
    );
  });
});
