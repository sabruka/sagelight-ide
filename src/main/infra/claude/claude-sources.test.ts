import { DEFAULT_STATUS_TRANSLATIONS } from '@shared/statuses';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SourceNeedsSetupError } from '../../domain/ports';
import { expectContractItems } from '../../domain/testing/item-source-contract';
import { JiraRejected, JiraUnavailable } from '../jira/jira-api';
import type { ApiRows, FoundTicket } from '../jira/jira-rows';
import { READY_LIMIT } from '../jira/jira-rules';
import { itemId, type IntakeItem } from '@shared/domain';
import { ClaudeJiraSource, jiraItem, manySchema, outputSchema, slimSchema } from './claude-jira-source';
import type { PullRequestReviewLookup, PullRequestReviewState } from '../../domain/ports';
import { ClaudeSlackSource } from './claude-slack-source';
import { InvalidAgentOutputError, jsonSchemaOf } from './structured';
import { deps, fakeCatalog, fakeRunner } from './testing';

const signal = new AbortController().signal;

const assignedIssue = {
  key: 'PLAT-101',
  siteUrl: 'https://example.atlassian.net/',
  title: 'Invented: login times out on slow networks',
  summary: 'Users on 3G see a timeout after 10 s.',
  status: 'In Progress',
  priority: 'High',
  sprint: 'Invented Sprint 42',
  due: '2026-12-09',
  updated: '2026-12-05T10:15:30.000-05:00',
  assignment: 'assigned',
  statusCategory: 'in-progress',
};
const readyIssue = {
  ...assignedIssue,
  key: 'PLAT_OPS-7',
  title: 'Invented: rotate staging certificates',
  status: 'To Do',
  priority: null,
  due: null,
  assignment: 'unassigned',
};

describe('ClaudeJiraSource', () => {
  it('meets the ItemSource contract', async () => {
    const source = new ClaudeJiraSource(
      deps(
        fakeRunner({
          issues: [assignedIssue, readyIssue],
          sprintKeys: [],
          flaggedKeys: [],
          mergedKeys: [],
          addedIssues: [],
        }),
      ),
    );

    expectContractItems('jira', await source.fetch(signal));
  });

  it('builds the URL and workspace key itself and marks ready-to-pick-up tickets', async () => {
    const source = new ClaudeJiraSource(
      deps(
        fakeRunner({
          issues: [assignedIssue, readyIssue],
          sprintKeys: [],
          flaggedKeys: [],
          mergedKeys: [],
          addedIssues: [],
        }),
      ),
    );

    const [assigned, ready] = await source.fetch(signal);

    expect(assigned).toMatchObject({
      id: 'jira:PLAT-101',
      url: 'https://example.atlassian.net/browse/PLAT-101',
      workspaceKey: 'PLAT',
      updatedAt: '2026-12-05T15:15:30.000Z',
      metadata: { status: 'In Progress', priority: 'High', due: '2026-12-09', assignment: 'assigned' },
    });
    expect(ready).toMatchObject({ workspaceKey: 'PLAT_OPS', metadata: { assignment: 'unassigned' } });
  });

  it('keeps at most 10 ready-to-pick-up tickets, in the order given, and every assigned one', async () => {
    const ready = Array.from({ length: 12 }, (_, n) => ({ ...readyIssue, key: `OPS-${n + 1}` }));
    const assigned = Array.from({ length: 12 }, (_, n) => ({ ...assignedIssue, key: `PLAT-${n + 1}` }));
    const source = new ClaudeJiraSource(
      deps(
        fakeRunner({
          issues: [...ready, ...assigned],
          sprintKeys: [],
          flaggedKeys: [],
          mergedKeys: [],
          addedIssues: [],
        }),
      ),
    );

    const items = await source.fetch(signal);

    expect(items.filter((i) => i.metadata.assignment === 'assigned')).toHaveLength(12);
    expect(items.filter((i) => i.metadata.assignment === 'unassigned').map((i) => i.externalId)).toEqual(
      ready.slice(0, 10).map((issue) => issue.key),
    );
  });

  it("keeps each ticket's status category, and flags the tickets whose keys come back as flagged", () => {
    const answer = {
      issues: [assignedIssue, { ...readyIssue, statusCategory: null }],
      sprintKeys: [],
      flaggedKeys: ['PLAT-101'],
      mergedKeys: [],
      addedIssues: [],
    };
    return new ClaudeJiraSource(deps(fakeRunner(answer))).fetch(signal).then(([assigned, ready]) => {
      expect(assigned?.metadata).toMatchObject({ statusCategory: 'in-progress', flagged: true });
      expect(ready?.metadata).toMatchObject({ statusCategory: null, flagged: false });
    });
  });

  it('marks the tickets whose keys come back with their pull requests merged, and asks for the Development field', async () => {
    const answer = {
      issues: [assignedIssue, readyIssue],
      sprintKeys: [],
      flaggedKeys: [],
      mergedKeys: ['PLAT-101'],
      addedIssues: [],
    };
    const runner = fakeRunner(answer);
    const [assigned, ready] = await new ClaudeJiraSource(deps(runner)).fetch(signal);

    expect(assigned?.metadata.pullRequestsMerged).toBe(true);
    expect(ready?.metadata.pullRequestsMerged).toBe(false);
    expect(runner.queries[0]?.prompt).toContain('Development field');
    expect(runner.queries[0]?.prompt).toContain('"mergedKeys"');
  });

  it('asks for the status category and which tickets are flagged', async () => {
    const runner = fakeRunner({ issues: [], sprintKeys: [], flaggedKeys: [], mergedKeys: [], addedIssues: [] });
    await new ClaudeJiraSource(deps(runner)).fetch(signal);
    expect(runner.queries[0]?.prompt).toContain('statusCategory');
    expect(runner.queries[0]?.prompt).toContain('Flagged is not EMPTY');
  });

  it('refreshes the tickets the owner added by hand, and says who holds one when it is someone else', async () => {
    const { assignment: _assignment, ...fields } = assignedIssue;
    const theirs = { ...fields, key: 'GG-2013', status: 'In QA', assignedTo: 'Ben Leblanc', unassigned: false };
    const answer = {
      issues: [assignedIssue],
      sprintKeys: [],
      flaggedKeys: ['GG-2013'],
      mergedKeys: [],
      // PLAT-101 is the owner's own as well: the copy from the owner's list stands.
      addedIssues: [theirs, { ...fields, assignedTo: 'Someone Invented', unassigned: false }],
    };
    const source = new ClaudeJiraSource(deps(fakeRunner(answer)), () => ['GG-2013', 'PLAT-101']);

    const items = await source.fetch(signal);

    expect(items.map((item) => item.id)).toEqual(['jira:PLAT-101', 'jira:GG-2013']);
    expect(items[0]?.metadata).toMatchObject({ assignedTo: null });
    expect(items[1]?.metadata).toMatchObject({
      status: 'In QA',
      assignment: 'assigned',
      assignedTo: 'Ben Leblanc',
      flagged: true,
    });
  });

  it('re-reads the unresolved tickets the owner worked on, so one handed to someone else stays, until it is finished', async () => {
    const { assignment: _assignment, ...fields } = assignedIssue;
    const handedOff = { ...fields, key: 'GG-1187', status: 'In QA', assignedTo: 'Ben Leblanc', unassigned: false };
    const shipped = {
      ...fields,
      key: 'GG-1100',
      status: 'Released',
      statusCategory: 'done',
      assignedTo: 'Ben Leblanc',
      unassigned: false,
    };
    const closed = {
      ...fields,
      key: 'GG-1101',
      status: 'Closed',
      statusCategory: null,
      assignedTo: null,
      unassigned: false,
    };
    const answer = {
      issues: [],
      sprintKeys: [],
      flaggedKeys: [],
      mergedKeys: [],
      addedIssues: [
        handedOff,
        shipped,
        closed,
        { ...fields, key: 'GG-7', status: 'Done', statusCategory: 'done', assignedTo: null, unassigned: false },
      ],
    };
    const runner = fakeRunner(answer);
    const source = new ClaudeJiraSource(
      deps(runner),
      () => ['GG-7'],
      () => ['GG-1187', 'GG-1100', 'GG-1101', 'GG-7', 'not a key'],
    );

    const items = await source.fetch(signal);

    // GG-7 was added by hand, so it stays whatever its status; the worked-on ones stay only while unfinished.
    expect(items.map((item) => item.id)).toEqual(['jira:GG-1187', 'jira:GG-7']);
    expect(items[0]?.metadata).toMatchObject({ assignedTo: 'Ben Leblanc', status: 'In QA' });
    expect(runner.queries[0]?.prompt).toContain(
      'key in (GG-7) OR (key in (GG-1187, GG-1100, GG-1101) AND statusCategory != Done)',
    );
  });

  it('tells an added ticket nobody holds from one the owner holds, and asks for it', async () => {
    const { assignment: _assignment, ...fields } = assignedIssue;
    const answer = {
      issues: [
        { ...assignedIssue, key: 'GG-3' },
        { ...readyIssue, key: 'GG-4' },
      ],
      sprintKeys: [],
      flaggedKeys: [],
      mergedKeys: [],
      addedIssues: [
        { ...fields, key: 'GG-1', assignedTo: null, unassigned: true },
        { ...fields, key: 'GG-2', assignedTo: null, unassigned: false },
      ],
    };
    const runner = fakeRunner(answer);

    const items = await new ClaudeJiraSource(deps(runner), () => ['GG-1', 'GG-2']).fetch(signal);

    expect(items.map((item) => [item.externalId, item.metadata.noAssignee])).toEqual([
      ['GG-3', false],
      ['GG-4', true],
      ['GG-1', true],
      ['GG-2', false],
    ]);
    expect(JSON.stringify(runner.queries[0]?.schema)).toContain('True when the issue has no assignee');
  });

  it('keeps an added ticket in Icebox: the owner asked for it by name', async () => {
    const { assignment: _assignment, ...fields } = assignedIssue;
    const iced = { ...fields, key: 'GG-9', status: 'Icebox', assignedTo: null, unassigned: false };
    // The scout listed it among the owner's own too, where Icebox is left out.
    const answer = {
      issues: [{ ...assignedIssue, key: 'GG-9', status: 'Icebox' }],
      sprintKeys: [],
      flaggedKeys: [],
      mergedKeys: [],
      addedIssues: [iced],
    };

    const items = await new ClaudeJiraSource(deps(fakeRunner(answer)), () => ['GG-9']).fetch(signal);

    expect(items.map((item) => item.id)).toEqual(['jira:GG-9']);
  });

  it('asks for the added tickets by key, only well-formed keys, and for none when there are none', async () => {
    const runner = fakeRunner(
      { issues: [], sprintKeys: [], flaggedKeys: [], mergedKeys: [], addedIssues: [] },
      { issues: [], sprintKeys: [], flaggedKeys: [], mergedKeys: [], addedIssues: [] },
    );
    await new ClaudeJiraSource(deps(runner), () => ['GG-2013', 'GG-1) OR (1=1', 'PLAT-7']).fetch(signal);
    await new ClaudeJiraSource(deps(runner)).fetch(signal);

    expect(runner.queries[0]?.prompt).toContain('key in (GG-2013, PLAT-7)');
    expect(runner.queries[0]?.prompt).not.toContain('1=1');
    expect(runner.queries[1]?.prompt).not.toContain('key in (GG');
  });

  it('leaves out Icebox tickets, whatever the case, before counting the 10 ready ones', async () => {
    const iced = [
      { ...assignedIssue, key: 'PLAT-900', status: 'Icebox' },
      ...Array.from({ length: 3 }, (_, n) => ({ ...readyIssue, key: `OPS-${90 + n}`, status: ' ICEBOX ' })),
    ];
    const ready = Array.from({ length: 10 }, (_, n) => ({ ...readyIssue, key: `OPS-${n + 1}` }));
    const runner = fakeRunner({
      issues: [...iced, assignedIssue, ...ready],
      sprintKeys: [],
      flaggedKeys: [],
      mergedKeys: [],
      addedIssues: [],
    });

    const items = await new ClaudeJiraSource(deps(runner)).fetch(signal);

    expect(items.map((i) => i.externalId)).toEqual(['PLAT-101', ...ready.map((issue) => issue.key)]);
    expect(runner.queries[0]?.prompt).toContain('AND status not in ("Icebox")');
  });

  it('leaves out every name the owner gives Icebox, in the JQL and in what comes back', async () => {
    const parked = { ...assignedIssue, key: 'PLAT-901', status: 'On Ice' };
    const runner = fakeRunner({
      issues: [parked, assignedIssue],
      sprintKeys: [],
      flaggedKeys: [],
      mergedKeys: [],
      addedIssues: [],
    });
    const settings = { statusTranslations: { ...DEFAULT_STATUS_TRANSLATIONS, icebox: ['On Ice'] } };

    const items = await new ClaudeJiraSource(deps(runner, undefined, settings)).fetch(signal);

    expect(items.map((i) => i.externalId)).toEqual(['PLAT-101']);
    expect(runner.queries[0]?.prompt).toContain('AND status not in ("Icebox", "On Ice")');
  });

  it('asks with the jira-scout prompt, its tools, the fetch model and today’s date', async () => {
    const runner = fakeRunner({ issues: [], sprintKeys: [], flaggedKeys: [], mergedKeys: [], addedIssues: [] });

    await new ClaudeJiraSource(deps(runner)).fetch(signal);

    expect(runner.queries[0]).toMatchObject({
      systemPrompt: 'jira-scout system prompt',
      allowedTools: ['mcp__fake__jira-scout_search'],
      model: 'fetch-model',
      prompt: expect.stringContaining('Today is 2026-12-07.'),
      signal,
    });
    expect(runner.queries[0]?.prompt).toContain('Ready to pick up');
    expect(runner.queries[0]?.prompt).toContain('at most 10');
    expect(runner.queries[0]?.prompt).toContain(
      'run the JQL `assignee = currentUser() AND sprint in openSprints() AND resolution = Unresolved`',
    );
  });

  it('takes sprint membership from the open-sprint query, not from what the model read on each issue', async () => {
    const missed = { ...assignedIssue, key: 'PLAT-201', sprint: null };
    const closedSprint = { ...assignedIssue, key: 'PLAT-202', sprint: 'Invented Sprint 30' };
    const named = { ...assignedIssue, key: 'PLAT-203' };
    const ready = { ...readyIssue, key: 'PLAT-204', sprint: null };
    const answer = {
      issues: [missed, closedSprint, named, ready],
      sprintKeys: ['PLAT-201', 'PLAT-203'],
      flaggedKeys: [],
      mergedKeys: [],
      addedIssues: [],
    };

    const items = await new ClaudeJiraSource(deps(fakeRunner(answer))).fetch(signal);

    expect(items.map((item) => [item.externalId, item.metadata.sprint])).toEqual([
      ['PLAT-201', 'Open sprint'],
      ['PLAT-202', null],
      ['PLAT-203', 'Invented Sprint 42'],
      ['PLAT-204', 'Open sprint'],
    ]);
  });

  it('retries when the answer leaves out the open-sprint keys', async () => {
    const runner = fakeRunner(
      { issues: [assignedIssue] },
      { issues: [assignedIssue], sprintKeys: ['PLAT-101'], flaggedKeys: [], mergedKeys: [], addedIssues: [] },
    );

    const [item] = await new ClaudeJiraSource(deps(runner)).fetch(signal);

    expect(item?.metadata.sprint).toBe('Invented Sprint 42');
    expect(runner.queries[1]?.prompt).toContain('sprintKeys');
  });

  it('retries once with the validation error, then succeeds', async () => {
    const invented = {
      issues: [{ ...assignedIssue, key: 'not a key' }],
      sprintKeys: [],
      flaggedKeys: [],
      mergedKeys: [],
      addedIssues: [],
    };
    const runner = fakeRunner(invented, {
      issues: [assignedIssue],
      sprintKeys: [],
      flaggedKeys: [],
      mergedKeys: [],
      addedIssues: [],
    });

    const items = await new ClaudeJiraSource(deps(runner)).fetch(signal);

    expect(items.map((i) => i.externalId)).toEqual(['PLAT-101']);
    expect(runner.queries).toHaveLength(2);
    expect(runner.queries[1]?.prompt).toContain('failed validation');
    expect(runner.queries[1]?.prompt).toContain('not a key');
  });

  it('gives up after a second invalid answer', async () => {
    const runner = fakeRunner({ issues: 'none' }, { issues: [{ key: 'PLAT-1' }] });

    await expect(new ClaudeJiraSource(deps(runner)).fetch(signal)).rejects.toBeInstanceOf(InvalidAgentOutputError);
    expect(runner.queries).toHaveLength(2);
  });

  it('needs setup when jira-scout lists no tools', async () => {
    const source = new ClaudeJiraSource(deps(fakeRunner(), fakeCatalog({ 'jira-scout': [] })));

    await expect(source.fetch(signal)).rejects.toBeInstanceOf(SourceNeedsSetupError);
  });
});

describe('ClaudeJiraSource.fetchOne', () => {
  const { assignment: _a, ...fields } = assignedIssue;
  const one = { ...fields, assignedTo: null, unassigned: false, inOpenSprint: true, flagged: false, merged: true };
  const seeded = async () => {
    const [item] = await new ClaudeJiraSource(
      deps(fakeRunner({ issues: [assignedIssue], sprintKeys: [], flaggedKeys: [], mergedKeys: [], addedIssues: [] })),
    ).fetch(signal);
    return item!;
  };

  it('reads that one ticket again, with who holds it, its sprint and merged PRs', async () => {
    const runner = fakeRunner({ ...one, status: 'In Review' });
    const item = await new ClaudeJiraSource(deps(runner)).fetchOne(await seeded(), signal);

    expect(item).toMatchObject({
      id: 'jira:PLAT-101',
      metadata: {
        status: 'In Review',
        assignedTo: null,
        sprint: 'Invented Sprint 42',
        pullRequestsMerged: true,
        assignment: 'assigned',
      },
    });
    expect(runner.queries[0]?.prompt).toContain('Read the Jira issue PLAT-101 and nothing else');
    expect(runner.queries[0]?.maxTurns).toBeLessThanOrEqual(12);
  });

  it('gives no sprint to a ticket someone else holds, even in an open sprint, as the API read does', async () => {
    const runner = fakeRunner({ ...one, assignedTo: 'Ben (invented)' });
    const item = await new ClaudeJiraSource(deps(runner)).fetchOne(await seeded(), signal);

    expect(item?.metadata).toMatchObject({ assignedTo: 'Ben (invented)', sprint: null, assignment: 'assigned' });
  });

  it('keeps an assigned row assigned once nobody holds it: only a ready ticket reads as unassigned', async () => {
    const runner = fakeRunner({ ...one, unassigned: true });
    const item = await new ClaudeJiraSource(deps(runner)).fetchOne(await seeded(), signal);

    expect(item?.metadata).toMatchObject({ assignedTo: null, sprint: null, assignment: 'assigned' });
  });

  it('marks noAssignee only when nobody holds the ticket', async () => {
    const read = (patch: Record<string, unknown>) =>
      seeded().then((item) => new ClaudeJiraSource(deps(fakeRunner({ ...one, ...patch }))).fetchOne(item, signal));

    expect((await read({ unassigned: true }))?.metadata).toMatchObject({ noAssignee: true });
    expect((await read({}))?.metadata).toMatchObject({ noAssignee: false });
    expect((await read({ assignedTo: 'Ben (invented)' }))?.metadata).toMatchObject({ noAssignee: false });
  });

  it('keeps a ready row ready while nobody holds it, in its open sprint', async () => {
    const ready = { ...(await seeded()), metadata: { ...(await seeded()).metadata, assignment: 'unassigned' } };
    const runner = fakeRunner({ ...one, unassigned: true });
    const item = await new ClaudeJiraSource(deps(runner)).fetchOne(ready, signal);

    expect(item?.metadata).toMatchObject({ sprint: 'Invented Sprint 42', assignment: 'unassigned' });
  });

  it("keeps the row's summary over the one this read wrote, and takes the read's when the row has none", async () => {
    const runner = () => fakeRunner({ ...one, summary: 'A summary this read wrote.' });
    const row = await seeded();
    const kept = await new ClaudeJiraSource(deps(runner())).fetchOne(row, signal);
    const filled = await new ClaudeJiraSource(deps(runner())).fetchOne({ ...row, summary: '' }, signal);

    expect(kept?.summary).toBe(assignedIssue.summary);
    expect(filled?.summary).toBe('A summary this read wrote.');
  });

  it('is null once the ticket is done, Won’t Do or iced, by category or translation', async () => {
    const read = (patch: Record<string, unknown>) =>
      seeded().then((item) => new ClaudeJiraSource(deps(fakeRunner({ ...one, ...patch }))).fetchOne(item, signal));
    expect(await read({ status: 'Shipped', statusCategory: 'done' })).toBeNull();
    expect(await read({ status: "Won't Do", statusCategory: null })).toBeNull();
    expect(await read({ status: 'Icebox', statusCategory: 'to-do' })).toBeNull();
    expect(await read({ status: 'In QA' })).not.toBeNull();
  });

  it('asks again when Claude answers about another ticket', async () => {
    const runner = fakeRunner({ ...one, key: 'PLAT-102' }, one);
    const item = await new ClaudeJiraSource(deps(runner)).fetchOne(await seeded(), signal);

    expect(item?.id).toBe('jira:PLAT-101');
    expect(runner.queries).toHaveLength(2);
  });
});

const dm = {
  channelId: 'D0INVENTED1',
  ts: '1765000000.123456',
  threadTs: null,
  channelName: 'Dana (invented)',
  isDm: true,
  sender: 'Dana',
  ask: 'Can you look at the invented rollout plan?',
  context: 'She needs a yes or no before Friday.',
  replyCount: 0,
  onCall: false,
  mention: false,
  reviewRequest: false,
  prUrl: null,
  ownerInThread: false,
  answeredByOthers: false,
  certainty: 100,
  certaintyReason: 'A DM to the owner, unanswered.',
};
const threadReply = {
  ...dm,
  channelId: 'C0INVENTED2',
  ts: '1765000100.000200',
  threadTs: '1765000000.000100',
  channelName: '#invented-eng',
  isDm: false,
  sender: 'Lee',
  replyCount: 4,
};

/** GitHub, as the Slack source asks it about a PR a message wants reviewed: `states` by URL; null for any other. */
const reviewLookup = (states: Record<string, PullRequestReviewState> = {}) => {
  const asked: string[] = [];
  const lookup: PullRequestReviewLookup = {
    reviewState: async (url) => {
      asked.push(url);
      return states[url] ?? null;
    },
  };
  return { lookup, asked };
};
const slackSource = (sourceDeps: ConstructorParameters<typeof ClaudeSlackSource>[0], lookup = reviewLookup().lookup) =>
  new ClaudeSlackSource(sourceDeps, lookup);

describe('ClaudeSlackSource', () => {
  const answer = { workspaceUrl: 'https://invented.slack.com', messages: [dm, threadReply] };

  it('meets the ItemSource contract', async () => {
    expectContractItems('slack', await slackSource(deps(fakeRunner(answer))).fetch(signal));
  });

  it('builds ids and permalinks from the channel id and ts', async () => {
    const [direct, reply] = await slackSource(deps(fakeRunner(answer))).fetch(signal);

    expect(direct).toMatchObject({
      id: 'slack:D0INVENTED1/1765000000.123456',
      title: 'Dana: Can you look at the invented rollout plan?',
      url: 'https://invented.slack.com/archives/D0INVENTED1/p1765000000123456',
      updatedAt: new Date(1765000000123).toISOString(),
      workspaceKey: null,
      metadata: { channel: 'Dana (invented)', isDm: true, replyCount: 0 },
    });
    expect(reply?.url).toBe(
      'https://invented.slack.com/archives/C0INVENTED2/p1765000100000200?thread_ts=1765000000.000100&cid=C0INVENTED2',
    );
  });

  it('looks back seven days with the slack-scout prompt and tools', async () => {
    const runner = fakeRunner({ workspaceUrl: null, messages: [] });

    expect(await slackSource(deps(runner)).fetch(signal)).toEqual([]);
    expect(runner.queries[0]).toMatchObject({
      systemPrompt: 'slack-scout system prompt',
      allowedTools: ['mcp__fake__slack-scout_search'],
      prompt: expect.stringContaining('since 2026-11-30'),
      maxTurns: 80,
    });
  });

  it('keeps messages the scout scored 25 or more, each with its certainty and the reason', async () => {
    const sure = {
      ...threadReply,
      ts: '1765000300.000400',
      certainty: 95,
      certaintyReason: 'Lee asks the owner by name.',
    };
    const unsure = { ...threadReply, ts: '1765000400.000500', certainty: 24, certaintyReason: 'A general question.' };
    const runner = fakeRunner({ ...answer, messages: [dm, sure, unsure] });

    const items = await slackSource(deps(runner)).fetch(signal);

    expect(items.map((item) => item.metadata)).toEqual([
      expect.objectContaining({ certainty: 100, certaintyReason: 'A DM to the owner, unanswered.' }),
      expect.objectContaining({ certainty: 95, certaintyReason: 'Lee asks the owner by name.' }),
    ]);
  });

  it('retries when a message comes without a certainty from 0 to 100', async () => {
    const runner = fakeRunner({ ...answer, messages: [{ ...dm, certainty: 101 }] }, answer);

    expect(await slackSource(deps(runner)).fetch(signal)).toHaveLength(2);
    expect(runner.queries[1]?.prompt).toContain('certainty');
  });

  it('also reads the threads the owner has posted in, and asks for a certainty with a reason', async () => {
    const runner = fakeRunner({ workspaceUrl: null, messages: [] });

    await slackSource(deps(runner)).fetch(signal);

    const prompt = runner.queries[0]?.prompt ?? '';
    expect(prompt).toContain('threads the owner has posted in');
    expect(prompt).toContain('"certainty"');
    expect(prompt).toContain('"certaintyReason"');
    expect(prompt).toContain('Leave out any message you score below 25');
  });

  it("gives the slack-scout the certainty anchors from the owner's design", () => {
    const scout = readFileSync(join(import.meta.dirname, '../../../../resources/agents/slack-scout.md'), 'utf8');

    for (const anchor of [
      '100: a DM to the owner, or an @mention of the owner, unanswered',
      '95: a thread where people address the owner by name or reply to the owner, unanswered',
      '85: an unanswered on-call question in an on-call channel; a review request in a review channel that names the owner',
      '75: a question in a thread the owner took part in',
      '60: a question in a review channel the owner is likely to know',
      'below 25: leave it out',
      'A request addressed to the team rather than to the owner scores at most 60',
    ])
      expect(scout).toContain(anchor);
  });

  it('asks for the GitHub PR a review request links', async () => {
    const runner = fakeRunner(answer);

    await slackSource(deps(runner)).fetch(signal);

    expect(runner.queries[0]?.prompt).toContain('"prUrl"');
  });

  describe('on-call channels', () => {
    const onCall = { onCall: { channels: ['invented-oncall'], teams: [] } };
    const question = {
      ...dm,
      channelId: 'C0INVENTED3',
      ts: '1765000200.000300',
      channelName: '#Invented-Oncall',
      isDm: false,
      sender: 'Kim',
      onCall: true,
    };

    it('marks a message from a configured on-call channel as on-call, and the rest as not', async () => {
      const runner = fakeRunner({ ...answer, messages: [dm, question] });

      const items = await slackSource(deps(runner, fakeCatalog(), onCall)).fetch(signal);

      expect(items.map((item) => [item.metadata.sender, item.metadata.onCall])).toEqual([
        ['Dana', false],
        ['Kim', true],
      ]);
    });

    it('does not count a message as on-call when its channel is not one the owner named', async () => {
      const elsewhere = { ...question, channelName: '#invented-random' };
      const runner = fakeRunner({ ...answer, messages: [elsewhere] });

      const [item] = await slackSource(deps(runner, fakeCatalog(), onCall)).fetch(signal);

      expect(item?.metadata.onCall).toBe(false);
    });

    it('asks for unanswered questions in the configured channels in the same run', async () => {
      const runner = fakeRunner({ workspaceUrl: null, messages: [] });

      await slackSource(deps(runner, fakeCatalog(), onCall)).fetch(signal);

      expect(runner.queries).toHaveLength(1);
      expect(runner.queries[0]?.prompt).toContain('#invented-oncall that nobody has answered');
      expect(runner.queries[0]?.prompt).toContain('Skip bot messages');
    });

    it('asks for no on-call questions when the owner names no channels', async () => {
      const runner = fakeRunner({ workspaceUrl: null, messages: [] });
      const none = { onCall: { channels: [], teams: [] } };

      await slackSource(deps(runner, fakeCatalog(), none)).fetch(signal);

      expect(runner.queries[0]?.prompt).not.toContain('on-call questions');
      expect(runner.queries[0]?.prompt).toContain('Set "onCall" to false for every message.');
    });
  });

  describe('review requests', () => {
    const support = { reviewChannel: 'invented-reviews' };
    const request = {
      ...threadReply,
      channelId: 'C0INVENTED4',
      ts: '1765000300.000400',
      channelName: '#Invented-Reviews',
      sender: 'Sam',
      ask: 'Ready for review again',
      reviewRequest: true,
    };
    const flaggedIn = async (settings: object, ...messages: object[]) => {
      const runner = fakeRunner({ ...answer, messages });
      const items = await slackSource(deps(runner, fakeCatalog(), settings)).fetch(signal);
      return items.map((item) => [item.metadata.sender, item.metadata.reviewRequest]);
    };
    const flagged = (...messages: object[]) => flaggedIn(support, ...messages);

    it('trusts the flag in the review channel, in a DM and in a mention', async () => {
      expect(
        await flagged(
          request,
          { ...dm, reviewRequest: true },
          { ...request, ts: '1765000302.000400', channelName: '#invented-random', mention: true, sender: 'Max' },
        ),
      ).toEqual([
        ['Sam', true],
        ['Dana', true],
        ['Max', true],
      ]);
    });

    it('matches the review channel by id too', async () => {
      const renamed = { ...request, channelId: 'C0INVENTED5', channelName: '#renamed', sender: 'Ira' };
      expect(await flaggedIn({ reviewChannel: 'C0INVENTED5' }, renamed)).toEqual([['Ira', true]]);
    });

    it('does not trust the flag in another channel without a mention, nor a message the model did not flag', async () => {
      expect(
        await flagged(
          { ...request, channelName: '#invented-random' },
          { ...request, ts: '1765000301.000400', sender: 'Ira', reviewRequest: false },
        ),
      ).toEqual([
        ['Sam', false],
        ['Ira', false],
      ]);
    });

    it('keeps an answered review-channel request only when it mentions the owner or the owner took part in its thread', async () => {
      const answered = { ...request, answeredByOthers: true };

      expect(
        await flagged(
          answered,
          { ...answered, ts: '1765000301.000400', sender: 'Ira', ownerInThread: true },
          { ...answered, ts: '1765000302.000400', sender: 'Max', mention: true },
          { ...request, ts: '1765000303.000400', sender: 'Uma' },
          { ...dm, reviewRequest: true, answeredByOthers: true },
        ),
      ).toEqual([
        ['Ira', true],
        ['Max', true],
        ['Uma', true],
        ['Dana', true],
      ]);
    });

    describe('checked on GitHub', () => {
      const pr = (n: number) => `https://github.com/invented/web/pull/${n}`;
      const waiting: PullRequestReviewState = {
        open: true,
        approved: false,
        reviewedByOwner: false,
        ownerRequested: false,
      };
      const asking = (sender: string, n: number, extra: object = {}) => ({
        ...request,
        ts: `17650004${String(n).padStart(2, '0')}.000400`,
        sender,
        prUrl: pr(n),
        ...extra,
      });
      const kept = async (states: Record<string, PullRequestReviewState>, ...messages: object[]) => {
        const { lookup, asked } = reviewLookup(states);
        const runner = fakeRunner({ ...answer, messages });
        const items = await slackSource(deps(runner, fakeCatalog(), support), lookup).fetch(signal);
        return { senders: items.map((item) => item.metadata.sender), asked };
      };

      it('drops a request whose PR is merged or closed, or that the owner already reviewed', async () => {
        const { senders } = await kept(
          {
            [pr(1)]: { ...waiting, open: false },
            [pr(2)]: { ...waiting, reviewedByOwner: true },
            [pr(3)]: waiting,
          },
          asking('Merged', 1),
          asking('Reviewed', 2),
          asking('Waiting', 3),
        );

        expect(senders).toEqual(['Waiting']);
      });

      it('drops an approved PR asked of the team, but keeps one GitHub or the message asks of the owner', async () => {
        const approved = { ...waiting, approved: true };
        const { senders } = await kept(
          {
            [pr(4)]: approved,
            [pr(5)]: { ...approved, ownerRequested: true },
            [pr(6)]: approved,
            [pr(7)]: { ...waiting, reviewedByOwner: true, ownerRequested: true },
          },
          asking('Team', 4),
          asking('Requested', 5),
          asking('Mentioned', 6, { mention: true }),
          asking('ReRequested', 7),
        );

        expect(senders).toEqual(['Requested', 'Mentioned', 'ReRequested']);
      });

      it('keeps a request GitHub cannot answer for, or that links no PR, and checks only review requests', async () => {
        const { senders, asked } = await kept(
          {},
          asking('Unknown', 8),
          { ...request, ts: '1765000409.000400', sender: 'Doc', prUrl: null },
          { ...dm, prUrl: pr(9) },
        );

        expect(senders).toEqual(['Unknown', 'Doc', 'Dana']);
        expect(asked).toEqual([pr(8)]);
      });

      it('reads the PR link down to its number, and checks no link that is not a GitHub PR', async () => {
        const { asked } = await kept(
          {},
          asking('Files', 10, { prUrl: `${pr(10)}/files` }),
          asking('Elsewhere', 11, { prUrl: 'https://example.com/invented/web/pull/11' }),
        );

        expect(asked).toEqual([pr(10)]);
      });
    });

    it('asks only for review requests that mention the owner, involve the owner, or nobody has answered', async () => {
      const runner = fakeRunner({ workspaceUrl: null, messages: [] });

      await slackSource(deps(runner, fakeCatalog(), support)).fetch(signal);

      expect(runner.queries[0]?.prompt).toContain(
        'it @mentions the owner, the owner posted earlier in its thread, or nobody else has answered it yet',
      );
    });

    it('asks for review requests in the configured channels, thread replies included, in the same run', async () => {
      const runner = fakeRunner({ workspaceUrl: null, messages: [] });

      await slackSource(deps(runner, fakeCatalog(), support)).fetch(signal);

      expect(runner.queries).toHaveLength(1);
      const prompt = runner.queries[0]?.prompt;
      expect(prompt).toContain('in #invented-reviews that ask for a review of a PR, doc, spike or design');
      expect(prompt).toContain('slack_read_thread');
      expect(prompt).toContain('Report the request itself, even when it is a reply');
      expect(prompt).toContain('nor reacted to');
    });

    it('asks for review requests in DMs and mentions only when the owner names no review channel', async () => {
      const runner = fakeRunner({ workspaceUrl: null, messages: [] });

      await slackSource(deps(runner, fakeCatalog(), { reviewChannel: '' })).fetch(signal);

      expect(runner.queries[0]?.prompt).not.toContain('Also collect review requests');
      expect(runner.queries[0]?.prompt).toContain('true for DMs and mentions that ask the owner for a review');
    });

    it('collects review requests from #gg-devs by default', async () => {
      const runner = fakeRunner({ workspaceUrl: null, messages: [] });

      await slackSource(deps(runner)).fetch(signal);

      expect(runner.queries[0]?.prompt).toContain('in #gg-devs that ask for a review');
    });
  });

  it('retries when the model invents a channel id', async () => {
    const invented = { ...answer, messages: [{ ...dm, channelId: 'general' }] };
    const runner = fakeRunner(invented, answer);

    expect(await slackSource(deps(runner)).fetch(signal)).toHaveLength(2);
    expect(runner.queries[1]?.prompt).toContain('general');
  });

  it('retries when messages come without a workspace URL', async () => {
    const runner = fakeRunner({ workspaceUrl: null, messages: [dm] }, answer);

    expect(await slackSource(deps(runner)).fetch(signal)).toHaveLength(2);
    expect(runner.queries[1]?.prompt).toContain('workspaceUrl');
  });
});

describe('ClaudeSlackSource.fetchOne', () => {
  const answer = { workspaceUrl: 'https://invented.slack.com', messages: [dm] };
  const seeded = async (patch: Record<string, unknown> = {}) => {
    const [item] = await slackSource(deps(fakeRunner({ ...answer, messages: [{ ...dm, ...patch }] }))).fetch(signal);
    return item!;
  };
  const one = {
    found: true,
    ownerAnswered: false,
    replyCount: 2,
    ownerInThread: false,
    answeredByOthers: false,
    prUrl: null,
  };

  it('reads the message and its thread again, keeping the row and taking the new reply count', async () => {
    const before = await seeded();
    const runner = fakeRunner(one);
    const item = await slackSource(deps(runner)).fetchOne(before, signal);

    expect(item).toMatchObject({ id: before.id, title: before.title, metadata: { replyCount: 2, isDm: true } });
    expect(item?.fingerprint).not.toBe(before.fingerprint);
    expect(runner.queries[0]?.prompt).toContain(before.url);
  });

  it('is null once the owner answered or Slack lost the message', async () => {
    const before = await seeded();
    expect(await slackSource(deps(fakeRunner({ ...one, ownerAnswered: true }))).fetchOne(before, signal)).toBeNull();
    expect(await slackSource(deps(fakeRunner({ ...one, found: false }))).fetchOne(before, signal)).toBeNull();
  });

  it('drops a review request once GitHub says its PR no longer waits', async () => {
    const before = await seeded({ reviewRequest: true });
    const url = 'https://github.com/acme/web/pull/7';
    const { lookup, asked } = reviewLookup({
      [url]: { open: false, approved: true, reviewedByOwner: false, ownerRequested: false },
    });
    const source = slackSource(deps(fakeRunner({ ...one, prUrl: `${url}/files` })), lookup);

    expect(await source.fetchOne(before, signal)).toBeNull();
    expect(asked).toEqual([url]);
  });
});

describe('ClaudeJiraSource.fetchOne through the API', () => {
  const { assignment: _a, ...fields } = assignedIssue;
  const one = { ...fields, assignedTo: null, unassigned: false, inOpenSprint: true, flagged: false, merged: true };
  const seeded = async () => {
    const [item] = await new ClaudeJiraSource(
      deps(fakeRunner({ issues: [assignedIssue], sprintKeys: [], flaggedKeys: [], mergedKeys: [], addedIssues: [] })),
    ).fetch(signal);
    return item!;
  };
  const rowsThat = (refresh: ApiRows['refresh'], handles = true): ApiRows => ({
    handles: () => handles,
    onSite: () => handles,
    refresh,
    notice: () => 'a notice',
    ready: async () => false,
    build: async () => {
      throw new Error('must not be called');
    },
  });

  it('reads through the API when the ticket is on the configured site, without Claude', async () => {
    const item = await seeded();
    const fresh = { ...item, title: 'From the API' };
    const runner = fakeRunner();
    const source = new ClaudeJiraSource(deps(runner), undefined, undefined, {
      rows: rowsThat(async () => new Map([[item.id, fresh]])),
    });
    expect(await source.fetchOne(item, signal)).toBe(fresh);
    expect(runner.queries).toHaveLength(0);
    expect(source.notice()).toBe('a notice');
  });

  it('returns null when the API says the row leaves', async () => {
    const item = await seeded();
    const source = new ClaudeJiraSource(deps(fakeRunner()), undefined, undefined, {
      rows: rowsThat(async () => new Map([[item.id, null]])),
    });
    expect(await source.fetchOne(item, signal)).toBeNull();
  });

  it('falls back to Claude on JiraUnavailable', async () => {
    const runner = fakeRunner(one);
    const source = new ClaudeJiraSource(deps(runner), undefined, undefined, {
      rows: rowsThat(async () => {
        throw new JiraUnavailable('down');
      }),
    });
    const item = await source.fetchOne(await seeded(), signal);
    expect(item?.id).toBe('jira:PLAT-101');
    expect(runner.queries).toHaveLength(1);
    expect(runner.queries[0]?.prompt).toContain('Read the Jira issue PLAT-101 and nothing else');
  });

  it('does not fall back on JiraRejected', async () => {
    const runner = fakeRunner(one);
    const source = new ClaudeJiraSource(deps(runner), undefined, undefined, {
      rows: rowsThat(async () => {
        throw new JiraRejected('Jira says no', 400);
      }),
    });
    await expect(source.fetchOne(await seeded(), signal)).rejects.toThrow('Jira says no');
    expect(runner.queries).toHaveLength(0);
  });

  it('rethrows a caller abort without asking Claude', async () => {
    const runner = fakeRunner(one);
    const reason = new Error('aborted by caller');
    const source = new ClaudeJiraSource(deps(runner), undefined, undefined, {
      rows: rowsThat(async () => {
        throw reason;
      }),
    });
    await expect(source.fetchOne(await seeded(), signal)).rejects.toBe(reason);
    expect(runner.queries).toHaveLength(0);
  });

  it('uses Claude for a ticket on another site', async () => {
    const runner = fakeRunner(one);
    const refresh = async () => {
      throw new Error('must not be called');
    };
    const source = new ClaudeJiraSource(deps(runner), undefined, undefined, { rows: rowsThat(refresh, false) });
    await source.fetchOne(await seeded(), signal);
    expect(runner.queries).toHaveLength(1);
  });
});

describe('ClaudeJiraSource.fetch through the API', () => {
  const SITE = 'https://example.atlassian.net';
  const OTHER = 'https://other.atlassian.net';
  const slim = (key: string, over: Record<string, unknown> = {}) => ({
    key,
    siteUrl: SITE,
    assignment: 'assigned',
    summary: `The scout on ${key}`,
    ...over,
  });
  const { assignment: _a, ...fields } = assignedIssue;
  const one = (key: string, over: Record<string, unknown> = {}) => ({
    ...fields,
    key,
    summary: `Claude on ${key}`,
    assignedTo: null,
    unassigned: false,
    inOpenSprint: false,
    flagged: false,
    merged: false,
    ...over,
  });
  const rowOf = (key: string, summary: string, siteUrl = SITE): IntakeItem =>
    jiraItem({ ...assignedIssue, key, summary, siteUrl, statusCategory: 'in-progress', assignment: 'assigned' }, null);
  const apiItemOf = (ticket: FoundTicket): IntakeItem => rowOf(ticket.key, ticket.summary ?? '');
  const fakeRows = (
    opts: { ready?: boolean; build?: (found: readonly FoundTicket[]) => Promise<IntakeItem[]> } = {},
  ) => {
    const built: FoundTicket[][] = [];
    const rows: ApiRows = {
      handles: () => true,
      onSite: (url) => url.startsWith(SITE),
      refresh: async () => new Map(),
      notice: () => null,
      ready: async () => opts.ready ?? true,
      build: async (found) => {
        built.push([...found]);
        return opts.build ? opts.build(found) : found.map(apiItemOf);
      },
    };
    return { rows, built };
  };
  const source = (
    runner: ReturnType<typeof fakeRunner>,
    rows: ApiRows,
    { added = [], worked = [], known = [] }: { added?: string[]; worked?: string[]; known?: IntakeItem[] } = {},
  ) =>
    new ClaudeJiraSource(
      deps(runner),
      () => added,
      () => worked,
      { rows, knownItem: (id) => known.find((item) => item.id === id) ?? null },
    );
  const unavailable = async (): Promise<IntakeItem[]> => {
    throw new JiraUnavailable('Jira is down');
  };

  it('with the API ready, the scout gets the slim prompt and schema', async () => {
    const runner = fakeRunner({ issues: [] });
    await source(runner, fakeRows().rows, { added: ['GG-9'], worked: ['GG-7'] }).fetch(signal);

    const query = runner.queries[0]!;
    expect(query.schema).toEqual(jsonSchemaOf(slimSchema));
    for (const word of ['sprintKeys', 'flaggedKeys', 'mergedKeys', 'addedIssues'])
      expect(query.prompt).not.toContain(word);
    expect(query.prompt).not.toContain('GG-9');
    expect(query.prompt).toContain('key, siteUrl, assignment and summary only');
    expect(query.prompt).toContain('use the open sprint only to find the ready-to-pick-up group');
    expect(query.prompt).not.toContain('Do not read sprints');
    expect(query.prompt).toContain(String(READY_LIMIT));
    expect(query.prompt).toContain('status not in ("Icebox")');
    expect(query.maxTurns).toBe(25);
  });

  it('the API fills every field', async () => {
    const runner = fakeRunner({ issues: [slim('GG-1'), slim('GG-2', { assignment: 'unassigned' })] });
    const returned: IntakeItem[] = [];
    const { rows, built } = fakeRows({
      build: async (found) => {
        returned.push(...found.map(apiItemOf));
        return returned;
      },
    });
    const known = [rowOf('GG-9', 'The row on GG-9')];

    const items = await source(runner, rows, { added: ['GG-9', 'GG-1'], worked: ['GG-7'], known }).fetch(signal);

    expect(built).toEqual([
      [
        { key: 'GG-1', ready: false, summary: 'The scout on GG-1', added: true, worked: false },
        { key: 'GG-2', ready: true, summary: 'The scout on GG-2', added: false, worked: false },
        { key: 'GG-9', ready: false, summary: 'The row on GG-9', added: true, worked: false },
        { key: 'GG-7', ready: false, summary: null, added: false, worked: true },
      ],
    ]);
    expect(items).toEqual(returned);
    expect(runner.queries).toHaveLength(1);
  });

  it("myself failing runs today's full prompt", async () => {
    const runner = fakeRunner({ issues: [], sprintKeys: [], flaggedKeys: [], mergedKeys: [], addedIssues: [] });
    const { rows, built } = fakeRows({ ready: false });
    await source(runner, rows).fetch(signal);

    expect(runner.queries[0]?.schema).toEqual(jsonSchemaOf(outputSchema));
    expect(runner.queries[0]?.maxTurns).toBe(40);
    expect(built).toEqual([]);
  });

  it('the API failing after the slim run reads those keys in one Claude call', async () => {
    const runner = fakeRunner(
      { issues: [slim('GG-1'), slim('GG-2', { assignment: 'unassigned' })] },
      { issues: [one('GG-1'), one('GG-2', { unassigned: true, inOpenSprint: true }), one('GG-9')] },
    );
    const { rows } = fakeRows({ build: unavailable });

    const items = await source(runner, rows, { added: ['GG-9'] }).fetch(signal);

    expect(runner.queries).toHaveLength(2);
    const query = runner.queries[1]!;
    expect(query.schema).toEqual(jsonSchemaOf(manySchema));
    expect(query.maxTurns).toBe(30);
    for (const key of ['GG-1', 'GG-2', 'GG-9']) expect(query.prompt).toContain(key);
    expect(items.map((item) => item.id)).toEqual(['jira:GG-1', 'jira:GG-2', 'jira:GG-9']);
    expect(items[1]?.metadata).toMatchObject({ assignment: 'unassigned', sprint: 'Invented Sprint 42' });
    expect(items[0]?.metadata).toMatchObject({ assignment: 'assigned', sprint: null });
  });

  it('the Claude read marks noAssignee on a ticket nobody holds, ready or not', async () => {
    const runner = fakeRunner(
      { issues: [slim('GG-1'), slim('GG-2', { assignment: 'unassigned' })] },
      {
        issues: [
          one('GG-1'),
          one('GG-2', { unassigned: true, inOpenSprint: true }),
          one('GG-9', { unassigned: true }),
          one('GG-8', { assignedTo: 'Ben (invented)' }),
        ],
      },
    );
    const { rows } = fakeRows({ build: unavailable });

    const items = await source(runner, rows, { added: ['GG-9', 'GG-8'] }).fetch(signal);

    expect(items.map((item) => [item.externalId, item.metadata.noAssignee])).toEqual([
      ['GG-1', false],
      ['GG-2', true],
      ['GG-9', true],
      ['GG-8', false],
    ]);
  });

  it('asks again when the Claude read answers about a key it was not asked for', async () => {
    const runner = fakeRunner({ issues: [slim('GG-1')] }, { issues: [one('GG-5')] }, { issues: [one('GG-1')] });
    const items = await source(runner, fakeRows({ build: unavailable }).rows).fetch(signal);

    expect(runner.queries).toHaveLength(3);
    expect(items.map((item) => item.id)).toEqual(['jira:GG-1']);
  });

  it('tickets on another site are read with Claude, the rest through the API', async () => {
    const runner = fakeRunner(
      { issues: [slim('GG-1'), slim('GG-2', { siteUrl: `${OTHER}/` })] },
      { issues: [one('GG-2', { siteUrl: OTHER }), one('GG-9', { siteUrl: OTHER })] },
    );
    const { rows, built } = fakeRows();
    const known = [rowOf('GG-9', 'The row on GG-9', OTHER)];

    const items = await source(runner, rows, { added: ['GG-9', 'GG-8'], known }).fetch(signal);

    expect(built.map((found) => found.map((ticket) => ticket.key))).toEqual([['GG-1', 'GG-8']]);
    const claude = runner.queries[1]!.prompt;
    expect(claude).toContain('GG-2');
    expect(claude).toContain('GG-9');
    expect(claude).not.toContain('GG-1');
    expect(claude).not.toContain('GG-8');
    expect(items.map((item) => item.id)).toEqual(['jira:GG-1', 'jira:GG-8', 'jira:GG-2', 'jira:GG-9']);
  });

  it('added and worked-on tickets keep their row summary on the Claude fallback read too', async () => {
    const runner = fakeRunner(
      { issues: [slim('GG-1')] },
      { issues: [one('GG-1'), one('GG-9'), one('GG-7'), one('GG-6')] },
    );
    const known = [rowOf('GG-9', 'The row on GG-9'), rowOf('GG-7', 'The row on GG-7'), rowOf('GG-6', '')];

    const items = await source(runner, fakeRows({ build: unavailable }).rows, {
      added: ['GG-9'],
      worked: ['GG-7', 'GG-6'],
      known,
    }).fetch(signal);

    expect(items.map((item) => item.summary)).toEqual([
      'The scout on GG-1',
      'The row on GG-9',
      'The row on GG-7',
      'Claude on GG-6',
    ]);
  });

  it("the Claude read applies today's rules: Icebox only when added, worked-on until settled, the ready limit", async () => {
    const ready = Array.from({ length: READY_LIMIT + 2 }, (_, i) => `RD-${i + 1}`);
    const runner = fakeRunner(
      { issues: [slim('GG-1'), ...ready.map((key) => slim(key, { assignment: 'unassigned' }))] },
      {
        issues: [
          one('GG-1', { status: 'Icebox' }),
          ...ready.map((key) => one(key, { unassigned: true })),
          one('GG-9', { status: 'Icebox' }),
          one('GG-7', { status: 'Done', statusCategory: 'done' }),
          one('GG-6', { unassigned: true }),
        ],
      },
    );

    const items = await source(runner, fakeRows({ build: unavailable }).rows, {
      added: ['GG-9'],
      worked: ['GG-7', 'GG-6'],
    }).fetch(signal);

    expect(items.map((item) => item.externalId)).toEqual([...ready.slice(0, READY_LIMIT), 'GG-9', 'GG-6']);
    // Only a ticket the scout found ready reads as unassigned; GG-6 nobody holds, but it was not found ready.
    expect(items.find((item) => item.id === itemId('jira', 'GG-6'))?.metadata).toMatchObject({
      assignment: 'assigned',
    });
  });

  it("JiraRejected from build fails the refresh with Jira's message", async () => {
    const runner = fakeRunner({ issues: [slim('GG-1')] });
    const { rows } = fakeRows({
      build: async () => {
        throw new JiraRejected('Jira says no', 400);
      },
    });

    await expect(source(runner, rows).fetch(signal)).rejects.toThrow('Jira says no');
    expect(runner.queries).toHaveLength(1);
  });
});
