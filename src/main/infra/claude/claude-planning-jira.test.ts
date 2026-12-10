import { describe, expect, it } from 'vitest';
import { ATLASSIAN_SITES, ClaudePlanningJira, JIRA_CREATE, JIRA_ISSUE, JIRA_SEARCH } from './claude-planning-jira';
import { deps, fakeCatalog, fakeRunner } from './testing';

const signal = new AbortController().signal;
const SITE = 'https://acme.atlassian.net';
const catalog = fakeCatalog({ 'planning-jira': [ATLASSIAN_SITES, JIRA_SEARCH, JIRA_ISSUE, JIRA_CREATE] });
const jira = (answer: unknown, site: string | null = SITE) => {
  const runner = fakeRunner(answer);
  return { runner, jira: new ClaudePlanningJira(deps(runner, catalog), () => site) };
};

describe('ClaudePlanningJira.readEpic', () => {
  it('reads the epic and its children with read tools only', async () => {
    const { runner, jira: reader } = jira({
      found: true,
      epic: {
        key: 'GG-1',
        summary: 'Checkout',
        status: 'In Progress',
        statusCategory: 'indeterminate',
        flagged: false,
        links: ['https://www.figma.com/file/a'],
      },
      children: [
        { key: 'GG-2', summary: '[QA] pass', status: 'To Do', statusCategory: 'new', labels: [] },
        { key: 'not a key', summary: 'x', status: 'x', statusCategory: null, labels: [] },
      ],
      error: null,
    });

    await expect(reader.readEpic('GG-1', signal)).resolves.toEqual({
      key: 'GG-1',
      summary: 'Checkout',
      status: 'In Progress',
      category: 'indeterminate',
      flagged: false,
      links: ['https://www.figma.com/file/a'],
      children: [{ key: 'GG-2', summary: '[QA] pass', status: 'To Do', category: 'new', labels: [] }],
    });
    const query = runner.queries[0]!;
    expect(query.systemPrompt).toBe('planning-jira system prompt');
    expect(query.prompt).toContain(`pass "${SITE}" as cloudId`);
    expect(query.prompt).toContain('JQL "parent = GG-1"');
    expect(query.allowedTools).not.toContain(JIRA_CREATE);
    expect(query.canUseTool?.(JIRA_CREATE, {})).toBe(false);
    expect(query.canUseTool?.(JIRA_SEARCH, {})).toBe(true);
  });

  it('drops empty and over-long links', async () => {
    const { jira: reader } = jira({
      found: true,
      epic: {
        key: 'GG-1',
        summary: 'Checkout',
        status: 'In Progress',
        statusCategory: 'indeterminate',
        flagged: false,
        links: ['', '  ', `https://example.com/${'a'.repeat(2000)}`, 'https://www.figma.com/file/a'],
      },
      children: [],
      error: null,
    });
    expect((await reader.readEpic('GG-1', signal)).links).toEqual(['https://www.figma.com/file/a']);
  });

  it("rejects with Jira's words when there is no such epic", async () => {
    const { jira: reader } = jira({ found: false, epic: null, children: [], error: 'Issue does not exist' });
    await expect(reader.readEpic('GG-404', signal)).rejects.toThrow('Issue does not exist');
  });
});

describe('ClaudePlanningJira.searchEpics', () => {
  it('runs one epic search by text, keeping only real keys', async () => {
    const { runner, jira: reader } = jira(
      {
        epics: [
          { key: 'GG-9', summary: 'Checkout v1' },
          { key: 'nope', summary: 'x' },
        ],
      },
      null,
    );
    await expect(reader.searchEpics('Checkout "v2"', signal)).resolves.toEqual([
      { key: 'GG-9', summary: 'Checkout v1' },
    ]);
    expect(runner.queries[0]?.prompt).toContain(
      'JQL "issuetype = Epic AND text ~ "Checkout v2" ORDER BY updated DESC"',
    );
    expect(runner.queries[0]?.prompt).toContain('on the first Jira site you can reach');
  });
});

describe('ClaudePlanningJira.createEpic', () => {
  const input = { summary: 'Checkout redesign', projectKey: 'GG' };

  it('lets the run create one Epic, in that project with that summary, and nothing else', async () => {
    const { runner, jira: writer } = jira({ created: true, key: 'GG-77', error: null });
    const run = writer.createEpic(input, signal);
    const gate = () => runner.queries[0]!.canUseTool!;
    await run.catch(() => undefined);
    // The fake runner answered before any tool call, so the gate never let a create through.
    await expect(run).rejects.toThrow(/no create went through/);

    const ok = { cloudId: SITE, projectKey: 'GG', issueTypeName: 'Epic', summary: 'Checkout redesign' };
    expect(gate()(JIRA_CREATE, { ...ok, issueTypeName: 'Story' })).toBe(false);
    expect(gate()(JIRA_CREATE, { ...ok, summary: 'Other' })).toBe(false);
    expect(gate()(JIRA_CREATE, { ...ok, description: 'more' })).toBe(false);
    expect(gate()(JIRA_CREATE, { ...ok, cloudId: 'https://other.atlassian.net' })).toBe(false);
    expect(gate()(JIRA_SEARCH, {})).toBe(false);
    expect(gate()(JIRA_CREATE, ok)).toBe(true);
    expect(gate()(JIRA_CREATE, ok)).toBe(false);
  });

  it('resolves with the new key once the create went through', async () => {
    const runner = fakeRunner({ created: true, key: 'gg-77', error: null });
    runner.runStructured = async (query) => {
      runner.queries.push(query);
      query.canUseTool?.(JIRA_CREATE, {
        cloudId: SITE,
        projectKey: 'GG',
        issueTypeName: 'Epic',
        summary: input.summary,
      });
      return { created: true, key: 'gg-77', error: null };
    };
    const writer = new ClaudePlanningJira(deps(runner, catalog), () => SITE);
    await expect(writer.createEpic(input, signal)).resolves.toEqual({ key: 'GG-77', summary: input.summary });
  });

  it("reports Jira's refusal", async () => {
    const { jira: writer } = jira({ created: false, key: null, error: 'Issue type Epic is not valid' });
    await expect(writer.createEpic(input, signal)).rejects.toThrow('Issue type Epic is not valid');
  });
});
