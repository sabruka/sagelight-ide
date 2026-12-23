import { describe, expect, it } from 'vitest';
import { JiraRejected, type JiraApi, type JiraField, type JiraRawIssue } from './jira-api';
import { JiraApiReader } from './jira-api-reader';

const SPRINT = 'com.pyxis.greenhopper.jira:gh-sprint';
const DEV = 'com.atlassian.jira.plugins.jira-development-integration-plugin:devsummarycf';
const MULTI = 'com.atlassian.jira.plugin.system.customfieldtypes:multicheckboxes';

const standardFields: JiraField[] = [
  { id: 'customfield_10020', name: 'Sprint (team)', custom: SPRINT },
  { id: 'customfield_10000', name: 'Development', custom: DEV },
  { id: 'customfield_10021', name: 'Flagged', custom: MULTI },
];

interface Stub {
  fields?: JiraField[];
  search?: (jql: string, fields: readonly string[]) => JiraRawIssue[] | Promise<JiraRawIssue[]>;
  site?: string | null;
}

function setup(stub: Stub = {}) {
  const searches: { jql: string; fields: readonly string[] }[] = [];
  let calls = 0;
  const api = {
    myself: async () => ({ accountId: 'me', displayName: 'Me' }),
    fields: async () => stub.fields ?? standardFields,
    site: () => (stub.site === undefined ? 'https://acme.atlassian.net' : stub.site),
    search: async (jql: string, fields: readonly string[]) => {
      calls++;
      searches.push({ jql, fields });
      return stub.search ? stub.search(jql, fields) : [];
    },
  } as unknown as JiraApi;
  return { reader: new JiraApiReader(api), searches, calls: () => calls };
}

const signal = new AbortController().signal;
const issue = (key: string, fields: Record<string, unknown> = {}): JiraRawIssue => ({
  key,
  fields: {
    summary: `Title ${key}`,
    status: { name: 'To Do', statusCategory: { key: 'new' } },
    updated: '2026-12-05T10:00:00Z',
    ...fields,
  },
});
const readOne = async (fields: Record<string, unknown>, stub: Stub = {}) => {
  const { reader } = setup({ ...stub, search: () => [issue('GG-1', fields)] });
  return (await reader.read(['GG-1'], signal)).get('GG-1')!;
};

describe('JiraApiReader', () => {
  it('asks for the standard fields and the custom fields found by schema type', async () => {
    const { reader, searches } = setup();
    await reader.read(['GG-1'], signal);
    expect(searches[0]!.fields).toEqual([
      'summary',
      'status',
      'issuetype',
      'assignee',
      'priority',
      'duedate',
      'updated',
      'description',
      'customfield_10020',
      'customfield_10000',
      'customfield_10021',
    ]);
    expect(searches[0]!.jql).toBe('key in (GG-1)');
  });

  it('finds Flagged by its multicheckbox type and name, else by name alone', async () => {
    const decoy: JiraField = { id: 'customfield_1', name: 'Flagged', custom: 'other:text' };
    const both = setup({ fields: [decoy, standardFields[2]!] });
    await both.reader.read(['GG-1'], signal);
    expect(both.searches[0]!.fields).toContain('customfield_10021');
    expect(both.searches[0]!.fields).not.toContain('customfield_1');
    const nameOnly = setup({ fields: [{ id: 'customfield_7', name: 'FLAGGED', custom: null }] });
    await nameOnly.reader.read(['GG-1'], signal);
    expect(nameOnly.searches[0]!.fields).toContain('customfield_7');
  });

  it('maps status categories', async () => {
    const cat = async (key: string | null) =>
      (await readOne({ status: { name: 'S', statusCategory: key ? { key } : undefined } })).statusCategory;
    expect(await cat('new')).toBe('to-do');
    expect(await cat('indeterminate')).toBe('in-progress');
    expect(await cat('done')).toBe('done');
    expect(await cat(null)).toBeNull();
  });

  it('reads the active sprint', async () => {
    const sprint = async (value: unknown) => (await readOne({ customfield_10020: value })).activeSprint;
    expect(
      await sprint([
        { state: 'closed', name: 'GG 41' },
        { state: 'active', name: 'GG 42' },
      ]),
    ).toBe('GG 42');
    expect(await sprint([{ state: 'active' }])).toBe('Open sprint');
    expect(
      await sprint([
        { state: 'closed', name: 'GG 41' },
        { state: 'future', name: 'GG 43' },
      ]),
    ).toBeNull();
    expect(await sprint(null)).toBeNull();
  });

  it('reads merged PRs from the Development text', async () => {
    const merged = async (value: unknown) => (await readOne({ customfield_10000: value })).merged;
    const text = (state: string) => `{pullrequest={dataType=pullrequest, state=${state}, stateCount=2}, json=…}`;
    expect(await merged(text('MERGED'))).toBe(true);
    expect(await merged(text('OPEN'))).toBe(false);
    expect(await merged(text('DECLINED'))).toBe(false);
    expect(await merged(null)).toBe(false);
  });

  it('reads Flagged as non-empty', async () => {
    expect((await readOne({ customfield_10021: [{ value: 'Impediment' }] })).flagged).toBe(true);
    expect((await readOne({ customfield_10021: null })).flagged).toBe(false);
    expect((await readOne({ customfield_10021: [] })).flagged).toBe(false);
  });

  it('reads priority, due, updated, title and the site', async () => {
    const read = await readOne({ priority: { name: 'High' }, duedate: '2026-12-20' });
    expect(read).toMatchObject({
      title: 'Title GG-1',
      priority: 'High',
      due: '2026-12-20',
      updated: '2026-12-05T10:00:00Z',
      siteUrl: 'https://acme.atlassian.net',
    });
    expect(await readOne({})).toMatchObject({ priority: null, due: null });
  });

  it("reads the issue type's name, null when Jira gives none", async () => {
    expect((await readOne({ issuetype: { name: 'Bug' } })).issueType).toBe('Bug');
    expect((await readOne({})).issueType).toBeNull();
  });

  it('heldByOwner compares the assignee with myself()', async () => {
    const mine = await readOne({ assignee: { accountId: 'me', displayName: 'Me' } });
    expect(mine).toMatchObject({ heldByOwner: true, assignee: { accountId: 'me', displayName: 'Me' } });
    const theirs = await readOne({ assignee: { accountId: 'x', displayName: 'Ana' } });
    expect(theirs.heldByOwner).toBe(false);
    expect(theirs.assignee?.displayName).toBe('Ana');
    expect(await readOne({ assignee: null })).toMatchObject({ heldByOwner: false, assignee: null });
  });

  it("excerpt is the description's first ADF paragraph as plain text", async () => {
    const adf = {
      type: 'doc',
      content: [
        { type: 'heading', content: [{ type: 'text', text: 'Heading' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Fix the ' },
            { type: 'text', text: 'login', marks: [{ type: 'strong' }] },
            { type: 'text', text: ' bug.' },
          ],
        },
        { type: 'paragraph', content: [{ type: 'text', text: 'Second.' }] },
      ],
    };
    expect((await readOne({ description: adf })).excerpt).toBe('Fix the login bug.');
    const long = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a'.repeat(300) }] }] };
    expect((await readOne({ description: long })).excerpt).toBe(`${'a'.repeat(199)}…`);
    expect((await readOne({ description: null })).excerpt).toBeNull();
    expect((await readOne({})).excerpt).toBeNull();
  });

  it('batches 150 keys into searches of 100', async () => {
    const keys = Array.from({ length: 150 }, (_, i) => `GG-${i + 1}`);
    const { reader, searches } = setup({
      search: (jql) => [...jql.matchAll(/GG-\d+/g)].map((m) => issue(m[0])),
    });
    const read = await reader.read(keys, signal);
    expect(searches.map((s) => s.jql.match(/GG-\d+/g)!.length)).toEqual([100, 50]);
    expect(searches.every((s) => /^key in \(.*\)$/.test(s.jql))).toBe(true);
    expect(read.size).toBe(150);
  });

  it('returns an empty map for no keys without calling the API', async () => {
    const { reader, calls } = setup();
    expect((await reader.read([], signal)).size).toBe(0);
    expect(calls()).toBe(0);
  });

  it('rejects JiraUnavailable when no site is configured', async () => {
    const { reader } = setup({ site: null });
    await expect(reader.read(['GG-1'], signal)).rejects.toMatchObject({ name: 'JiraUnavailable' });
  });

  it('drops keys Jira says do not exist and retries once', async () => {
    const missing = new JiraRejected("An issue with key 'GG-9' does not exist for field 'key'.", 400);
    let first = true;
    const { reader, searches } = setup({
      search: (jql) => {
        if (first) {
          first = false;
          throw missing;
        }
        return [...jql.matchAll(/GG-\d+/g)].map((m) => issue(m[0]));
      },
    });
    const read = await reader.read(['GG-1', 'GG-9', 'GG-2'], signal);
    expect(searches.map((s) => s.jql)).toEqual(['key in (GG-1, GG-9, GG-2)', 'key in (GG-1, GG-2)']);
    expect([...read.keys()]).toEqual(['GG-1', 'GG-2']);
  });

  it('propagates a second rejection, and a 400 naming no key', async () => {
    const reject = (m: string) => () => {
      throw new JiraRejected(m, 400);
    };
    const twice = setup({ search: reject("An issue with key 'GG-9' does not exist for field 'key'.") });
    await expect(twice.reader.read(['GG-1', 'GG-9'], signal)).rejects.toBeInstanceOf(JiraRejected);
    expect(twice.searches).toHaveLength(2);
    const unparsed = setup({ search: reject('Bad JQL') });
    await expect(unparsed.reader.read(['GG-1'], signal)).rejects.toBeInstanceOf(JiraRejected);
    expect(unparsed.searches).toHaveLength(1);
  });

  it('returns an empty map when every key is dropped', async () => {
    const { reader, searches } = setup({
      search: () => {
        throw new JiraRejected("An issue with key 'GG-9' does not exist for field 'key'.", 400);
      },
    });
    expect((await reader.read(['GG-9'], signal)).size).toBe(0);
    expect(searches).toHaveLength(1);
  });
});
