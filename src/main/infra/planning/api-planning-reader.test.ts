import { describe, expect, it } from 'vitest';
import { JiraApi, JiraUnavailable } from '../jira/jira-api';
import { adfLinks, ApiPlanningReader, jqlText } from './api-planning-reader';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Call {
  method: string;
  url: string;
  body: unknown;
}

function reader(route: (call: Call) => Response, configured = true) {
  const calls: Call[] = [];
  const fetchFn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const call = {
      method: init.method ?? 'GET',
      url: String(input),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    return route(call);
  }) as typeof fetch;
  const api = new JiraApi({
    credentials: () => (configured ? { site: 'https://acme.atlassian.net', email: 'a@b.co', token: 't' } : null),
    fetch: fetchFn,
  });
  return { planning: new ApiPlanningReader(api), calls };
}

const signal = new AbortController().signal;
const FIELDS = [{ id: 'customfield_10021', name: 'Flagged', schema: { custom: 'x:multicheckboxes' } }];

describe('ApiPlanningReader.readEpic', () => {
  it('reads the epic, its flag and description links, and its children by parent', async () => {
    const { planning, calls } = reader(({ url }) => {
      if (url.endsWith('/field')) return json(FIELDS);
      if (url.includes('/issue/GG-1'))
        return json({
          key: 'GG-1',
          fields: {
            summary: 'Checkout',
            status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
            customfield_10021: [{ value: 'Impediment' }],
            description: {
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [
                    {
                      type: 'text',
                      text: 'PRD',
                      marks: [
                        { type: 'link', attrs: { href: 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit' } },
                      ],
                    },
                    { type: 'inlineCard', attrs: { url: 'https://www.figma.com/file/abc' } },
                  ],
                },
              ],
            },
          },
        });
      return json({
        issues: [
          {
            key: 'GG-2',
            fields: { summary: '[QA] pass', status: { name: 'To Do', statusCategory: { key: 'new' } }, labels: ['QA'] },
          },
        ],
      });
    });

    await expect(planning.readEpic('GG-1', signal)).resolves.toEqual({
      key: 'GG-1',
      summary: 'Checkout',
      status: 'In Progress',
      category: 'indeterminate',
      flagged: true,
      links: ['https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit', 'https://www.figma.com/file/abc'],
      children: [{ key: 'GG-2', summary: '[QA] pass', status: 'To Do', category: 'new', labels: ['QA'] }],
    });
    expect(calls.find((c) => c.url.includes('/search/jql'))?.body).toMatchObject({
      jql: 'parent = GG-1 ORDER BY created ASC',
      fields: ['summary', 'status', 'labels'],
    });
  });
});

describe('ApiPlanningReader.searchEpics', () => {
  it('searches epics by text, with JQL syntax stripped from the words', async () => {
    const { planning, calls } = reader(() => json({ issues: [{ key: 'GG-9', fields: { summary: 'Checkout v1' } }] }));
    await expect(planning.searchEpics('Checkout "v2" (new)', signal)).resolves.toEqual([
      { key: 'GG-9', summary: 'Checkout v1' },
    ]);
    expect(calls[0]?.body).toMatchObject({
      jql: 'issuetype = Epic AND text ~ "Checkout v2 new" ORDER BY updated DESC',
      maxResults: 10,
    });
  });

  it('strips quotes, backslashes and operators', () => {
    expect(jqlText('a\\" OR b - c*')).toBe('a OR b c');
  });
});

describe('ApiPlanningReader.createEpic', () => {
  it('posts an Epic in the project, with the summary', async () => {
    const { planning, calls } = reader(() => json({ key: 'GG-77' }, 201));
    await expect(planning.createEpic({ summary: 'Checkout', projectKey: 'GG' }, signal)).resolves.toEqual({
      key: 'GG-77',
      summary: 'Checkout',
    });
    expect(calls[0]?.body).toEqual({
      fields: { project: { key: 'GG' }, issuetype: { name: 'Epic' }, summary: 'Checkout' },
    });
  });
});

describe('ApiPlanningReader.readRfc', () => {
  const PAGE = 'https://acme.atlassian.net/wiki/spaces/ENG/pages/123/RFC';

  it('reads the page status and links', async () => {
    const { planning, calls } = reader(() =>
      json({
        id: '123',
        title: 'RFC: Checkout',
        body: {
          storage: {
            value:
              '<table><tr><th>Status</th><td>In review</td></tr></table><p><a href="https://www.figma.com/file/abc">Design</a></p>',
          },
        },
      }),
    );
    await expect(planning.readRfc(PAGE, signal)).resolves.toEqual({
      title: 'RFC: Checkout',
      status: 'In review',
      links: ['https://www.figma.com/file/abc'],
    });
    expect(calls[0]?.url).toBe('https://acme.atlassian.net/wiki/api/v2/pages/123?body-format=storage');
  });

  it('refuses another site, a link without a page id, and no credentials', async () => {
    const { planning, calls } = reader(() => json({}));
    await expect(planning.readRfc('https://other.atlassian.net/wiki/spaces/X/pages/1/A', signal)).rejects.toThrow(
      /not on https:\/\/acme.atlassian.net/,
    );
    await expect(planning.readRfc('https://acme.atlassian.net/wiki/x/AbCd', signal)).rejects.toThrow(/page id/);
    expect(calls).toEqual([]);
    await expect(reader(() => json({}), false).planning.readRfc(PAGE, signal)).rejects.toBeInstanceOf(JiraUnavailable);
  });
});

describe('adfLinks', () => {
  it('reads a plain-text description too', () => {
    expect(adfLinks('See https://www.figma.com/file/abc, and more.')).toEqual(['https://www.figma.com/file/abc']);
  });

  it('drops a link too long to keep', () => {
    expect(adfLinks(`https://example.com/${'a'.repeat(2000)} https://www.figma.com/file/abc`)).toEqual([
      'https://www.figma.com/file/abc',
    ]);
  });
});
