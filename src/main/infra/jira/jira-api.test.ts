import { describe, expect, it } from 'vitest';
import { JiraApi, JiraRejected, JiraUnavailable, type JiraCredentials } from './jira-api';

interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}
type Handler = (req: Recorded, init: RequestInit) => Response | Promise<Response> | Error;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const creds = (over: Partial<JiraCredentials> = {}): JiraCredentials => ({
  site: 'https://acme.atlassian.net',
  email: 'a@b.co',
  token: 'tok',
  ...over,
});

function setup(handler: Handler, opts: { credentials?: () => JiraCredentials | null; baseUrl?: string } = {}) {
  const calls: Recorded[] = [];
  const fetchFn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const req: Recorded = {
      url: String(input),
      method: init.method ?? 'GET',
      headers: Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>)),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    calls.push(req);
    const out = await handler(req, init);
    if (out instanceof Error) throw out;
    return out;
  }) as typeof fetch;
  const api = new JiraApi({
    credentials: opts.credentials ?? (() => creds()),
    fetch: fetchFn,
    baseUrl: opts.baseUrl,
  });
  return { api, calls };
}

const sig = () => new AbortController().signal;

describe('JiraApi', () => {
  it('sends Basic auth for email:token to the site', async () => {
    const { api, calls } = setup(() => json({ accountId: 'x', displayName: 'Owner' }));
    await api.myself(sig());
    expect(calls[0]?.headers['Authorization']).toBe(`Basic ${btoa('a@b.co:tok')}`);
    expect(calls[0]?.url.startsWith('https://acme.atlassian.net/rest/api/3/')).toBe(true);
  });

  it('retries a 401 through the scoped gateway and remembers it', async () => {
    const { api, calls } = setup((req) => {
      if (req.url === 'https://acme.atlassian.net/_edge/tenant_info') return json({ cloudId: 'c-1' });
      if (req.url.startsWith('https://acme.atlassian.net/rest')) return json({}, 401);
      return req.url.endsWith('/search/jql') ? json({ issues: [] }) : json({ accountId: 'x', displayName: 'Owner' });
    });
    await api.myself(sig());
    await api.search('x', ['summary'], sig());
    const tenant = calls.find((c) => c.url.endsWith('/_edge/tenant_info'));
    expect(tenant?.headers['Authorization']).toBeUndefined();
    const urls = calls.map((c) => c.url);
    expect(urls[2]).toBe('https://api.atlassian.com/ex/jira/c-1/rest/api/3/myself');
    expect(urls[3]).toBe('https://api.atlassian.com/ex/jira/c-1/rest/api/3/search/jql');
    expect(urls).toHaveLength(4);
  });

  it('is unavailable when both token kinds get 401', async () => {
    const { api, calls } = setup((req) =>
      req.url.endsWith('/_edge/tenant_info') ? json({ cloudId: 'c-1' }) : json({}, 401),
    );
    await expect(api.myself(sig())).rejects.toBeInstanceOf(JiraUnavailable);
    expect(calls.filter((c) => c.url.endsWith('/_edge/tenant_info'))).toHaveLength(1);
  });

  it('pages search with nextPageToken', async () => {
    let n = 0;
    const { api, calls } = setup(() => {
      n++;
      return n === 1
        ? json({ issues: [{ key: 'A-1', fields: {} }], nextPageToken: 'p2' })
        : json({ issues: [{ key: 'A-2', fields: {} }] });
    });
    const out = await api.search('project = A', ['summary'], sig());
    expect(out.map((i) => i.key)).toEqual(['A-1', 'A-2']);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.url).toBe('https://acme.atlassian.net/rest/api/3/search/jql');
    expect(calls[0]?.body).toEqual({ jql: 'project = A', fields: ['summary'], maxResults: 100 });
    expect(calls[1]?.body).toEqual({
      jql: 'project = A',
      fields: ['summary'],
      maxResults: 100,
      nextPageToken: 'p2',
    });
  });

  it.each([401, 403, 429, 500])('types %i as JiraUnavailable', async (status) => {
    const { api } = setup((req) => (req.url.endsWith('/_edge/tenant_info') ? json({}, 500) : json({}, status)));
    await expect(api.myself(sig())).rejects.toBeInstanceOf(JiraUnavailable);
  });

  it('types a network error and Jira timeout as JiraUnavailable', async () => {
    const net = setup(() => new TypeError('fetch failed'));
    await expect(net.api.myself(sig())).rejects.toBeInstanceOf(JiraUnavailable);
    const slow = new JiraApi({
      credentials: () => creds(),
      timeoutMs: 5,
      fetch: ((_u: unknown, init: RequestInit) =>
        new Promise((_res, rej) => {
          init.signal?.addEventListener('abort', () => rej(init.signal?.reason));
        })) as typeof fetch,
    });
    await expect(slow.myself(sig())).rejects.toBeInstanceOf(JiraUnavailable);
  });

  it("types 400 and 404 as JiraRejected with Jira's words", async () => {
    const { api } = setup(() => json({ errorMessages: ['Issue does not exist'], errors: {} }, 404));
    const err = await api.comment('A-1', 'hi', sig()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(JiraRejected);
    expect((err as JiraRejected).message).toBe('Issue does not exist');
    expect((err as JiraRejected).status).toBe(404);
    const bad = setup(() => json({ errorMessages: [], errors: { resolution: 'Required' } }, 400));
    await expect(bad.api.transition('A-1', '31', sig())).rejects.toMatchObject({
      status: 400,
      message: 'Required',
    });
  });

  it("rejects with the caller's reason when the caller aborts", async () => {
    const reason = new Error('stop');
    const ctl = new AbortController();
    const { api } = setup(
      (_r, init) =>
        new Promise<Response>((_res, rej) => {
          init.signal?.addEventListener('abort', () => rej(init.signal?.reason));
          ctl.abort(reason);
        }),
    );
    const err = await api.myself(ctl.signal).catch((e: unknown) => e);
    expect(err).toBe(reason);
    expect(err).not.toBeInstanceOf(JiraUnavailable);
  });

  it('never puts the token in an error', async () => {
    const boom = setup(() => new Error(`boom Basic ${btoa('a@b.co:tok')} tok`));
    const e1 = await boom.api.myself(sig()).catch((e: unknown) => e as Error);
    expect(e1).toBeInstanceOf(JiraUnavailable);
    expect((e1 as Error).message).not.toContain('tok');
    expect((e1 as Error).message).not.toContain(btoa('a@b.co:tok'));
    const echo = setup(() => json({ errorMessages: ['bad credential tok here'], errors: {} }, 400));
    const e2 = await echo.api.comment('A-1', 'x', sig()).catch((e: unknown) => e as Error);
    expect(e2).toBeInstanceOf(JiraRejected);
    expect((e2 as Error).message).not.toContain('tok');
  });

  it('does not lock the token kind on a 503, so a later 401 still tries the gateway', async () => {
    let siteCalls = 0;
    const { api, calls } = setup((req) => {
      if (req.url.endsWith('/_edge/tenant_info')) return json({ cloudId: 'c-1' });
      if (req.url.startsWith('https://acme.atlassian.net/rest')) {
        siteCalls++;
        return json({}, siteCalls === 1 ? 503 : 401);
      }
      return json({ accountId: 'x', displayName: 'Owner' });
    });
    await expect(api.myself(sig())).rejects.toBeInstanceOf(JiraUnavailable);
    await expect(api.myself(sig())).resolves.toMatchObject({ displayName: 'Owner' });
    expect(calls.at(-1)?.url).toBe('https://api.atlassian.com/ex/jira/c-1/rest/api/3/myself');
  });

  it('keeps the 401 as JiraUnavailable when tenant_info is unparseable or its fetch throws', async () => {
    const garbled = setup((req) =>
      req.url.endsWith('/_edge/tenant_info') ? new Response('<html>', { status: 200 }) : json({}, 401),
    );
    await expect(garbled.api.myself(sig())).rejects.toBeInstanceOf(JiraUnavailable);
    const broken = setup((req) => (req.url.endsWith('/_edge/tenant_info') ? new TypeError('reset') : json({}, 401)));
    await expect(broken.api.myself(sig())).rejects.toBeInstanceOf(JiraUnavailable);
  });

  it('is unavailable when not configured, without calling fetch', async () => {
    const { api, calls } = setup(() => json({}), { credentials: () => null });
    expect(api.configured()).toBe(false);
    expect(api.site()).toBeNull();
    await expect(api.myself(sig())).rejects.toBeInstanceOf(JiraUnavailable);
    expect(calls).toHaveLength(0);
  });

  it('caches myself and fields until the credentials change', async () => {
    let current = creds();
    const { api, calls } = setup(
      (req) => {
        if (req.url.endsWith('/_edge/tenant_info')) return json({ cloudId: 'c-1' });
        if (req.url.endsWith('/field')) return json([{ id: 'summary', name: 'Summary' }]);
        if (req.url.startsWith('https://acme.atlassian.net')) return json({}, 401);
        return json({ accountId: 'x', displayName: 'Owner' });
      },
      { credentials: () => current },
    );
    await api.myself(sig());
    await api.myself(sig());
    await api.fields(sig());
    await api.fields(sig());
    // site 401, tenant_info, scoped myself, scoped field
    expect(calls).toHaveLength(4);
    current = creds({ token: 'tok2' });
    await api.myself(sig());
    expect(calls).toHaveLength(7);
    expect(calls[4]?.url).toBe('https://acme.atlassian.net/rest/api/3/myself');
  });

  it('maps fields with their custom schema', async () => {
    const { api } = setup(() =>
      json([
        { id: 'summary', name: 'Summary', schema: { type: 'string' } },
        { id: 'customfield_1', name: 'Sprint', schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint' } },
      ]),
    );
    expect(await api.fields(sig())).toEqual([
      { id: 'summary', name: 'Summary', custom: null },
      { id: 'customfield_1', name: 'Sprint', custom: 'com.pyxis.greenhopper.jira:gh-sprint' },
    ]);
  });

  it('handles only the configured site', () => {
    const { api } = setup(() => json({}));
    expect(api.handles('https://ACME.atlassian.net/browse/A-1')).toBe(true);
    expect(api.handles('https://other.atlassian.net/browse/A-1')).toBe(false);
    expect(api.handles('not a url')).toBe(false);
  });

  it("testConnection answers Connected or Jira's error, never rejects", async () => {
    const ok = setup(() => json({ accountId: 'x', displayName: 'Owner' }));
    expect(await ok.api.testConnection(sig())).toEqual({ ok: true, displayName: 'Owner' });
    const refused = setup(() => json({}, 401));
    expect(await refused.api.testConnection(sig())).toEqual({
      ok: false,
      message:
        'Jira refused this email and token (401). If your organization blocks API tokens, Sagelight keeps using Claude.',
    });
    const none = setup(() => json({}), { credentials: () => null });
    expect(await none.api.testConnection(sig())).toEqual({
      ok: false,
      message: 'Set the site, email and token first.',
    });
  });

  it('posts a comment as one ADF paragraph, lines joined by hard breaks', async () => {
    const { api, calls } = setup(() => json({}, 201));
    await api.comment('A-1', 'one\ntwo & <3 🎉', sig());
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.url).toBe('https://acme.atlassian.net/rest/api/3/issue/A-1/comment');
    expect(calls[0]?.body).toEqual({
      body: {
        type: 'doc',
        version: 1,
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'one' }, { type: 'hardBreak' }, { type: 'text', text: 'two & <3 🎉' }],
          },
        ],
      },
    });
  });

  it('transitions with and without a resolution', async () => {
    const { api, calls } = setup(() => new Response(null, { status: 204 }));
    await api.transition('A-1', '31', sig());
    await api.transition('A-1', '31', sig(), "Won't Do");
    expect(calls[0]?.url).toBe('https://acme.atlassian.net/rest/api/3/issue/A-1/transitions');
    expect(calls[0]?.body).toEqual({ transition: { id: '31' } });
    expect(calls[1]?.body).toEqual({
      transition: { id: '31' },
      fields: { resolution: { name: "Won't Do" } },
    });
  });

  it('reads transitions with their allowed resolutions', async () => {
    const { api, calls } = setup(() =>
      json({
        transitions: [
          {
            id: '31',
            name: 'Done',
            to: { name: 'Done', statusCategory: { key: 'done' } },
            fields: { resolution: { allowedValues: [{ name: 'Done' }, { name: "Won't Do" }] } },
          },
          { id: '11', name: 'Start', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
          { id: '12', name: 'Odd', to: { name: 'Odd', statusCategory: { key: 'undefined' } } },
        ],
      }),
    );
    const out = await api.transitions('A-1', sig());
    expect(calls[0]?.url).toBe('https://acme.atlassian.net/rest/api/3/issue/A-1/transitions?expand=transitions.fields');
    expect(out).toEqual([
      { id: '31', name: 'Done', to: { name: 'Done', category: 'done' }, resolutions: ['Done', "Won't Do"] },
      { id: '11', name: 'Start', to: { name: 'In Progress', category: 'indeterminate' }, resolutions: [] },
      { id: '12', name: 'Odd', to: { name: 'Odd', category: null }, resolutions: [] },
    ]);
  });

  it('assigns by accountId', async () => {
    const { api, calls } = setup(() => new Response(null, { status: 204 }));
    await api.assign('A-1', 'acct-ana', sig());
    expect(calls[0]?.method).toBe('PUT');
    expect(calls[0]?.url).toBe('https://acme.atlassian.net/rest/api/3/issue/A-1/assignee');
    expect(calls[0]?.body).toEqual({ accountId: 'acct-ana' });
  });

  it('unassigns with a null accountId', async () => {
    const { api, calls } = setup(() => new Response(null, { status: 204 }));
    await api.assign('A-1', null, sig());
    expect(calls[0]?.method).toBe('PUT');
    expect(calls[0]?.url).toBe('https://acme.atlassian.net/rest/api/3/issue/A-1/assignee');
    expect(calls[0]?.body).toEqual({ accountId: null });
  });

  it('sends every request to baseUrl without a scoped retry', async () => {
    const { api, calls } = setup(() => json({}, 401), { baseUrl: 'http://127.0.0.1:9' });
    await expect(api.myself(sig())).rejects.toBeInstanceOf(JiraUnavailable);
    expect(calls.map((c) => c.url)).toEqual(['http://127.0.0.1:9/rest/api/3/myself']);
  });

  it('calls an unparseable answer JiraRejected', async () => {
    const { api } = setup(() => json({ nope: true }));
    await expect(api.myself(sig())).rejects.toMatchObject({
      name: 'JiraRejected',
      message: 'Jira answered in an unexpected shape',
    });
  });
  it('reads one issue with only the fields asked for', async () => {
    const { api, calls } = setup(() => json({ key: 'GG-1', fields: { summary: 'Checkout' } }));
    await expect(api.issue('GG-1', ['summary', 'status'], sig())).resolves.toEqual({
      key: 'GG-1',
      fields: { summary: 'Checkout' },
    });
    expect(calls[0]?.url).toBe('https://acme.atlassian.net/rest/api/3/issue/GG-1?fields=summary,status');
  });

  it('reads one page of a search, no more', async () => {
    const { api, calls } = setup(() =>
      json({ issues: [{ key: 'A-1' }, { key: 'A-2' }, { key: 'A-3' }], nextPageToken: 'more' }),
    );
    const issues = await api.searchFirst('issuetype = Epic', ['summary'], 2, sig());
    expect(issues.map((i) => i.key)).toEqual(['A-1', 'A-2']);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({ jql: 'issuetype = Epic', fields: ['summary'], maxResults: 2 });
  });

  it('creates an issue and answers its key', async () => {
    const { api, calls } = setup(() => json({ id: '10', key: 'GG-77', self: 'x' }, 201));
    const fields = { project: { key: 'GG' }, issuetype: { name: 'Epic' }, summary: 'Checkout' };
    await expect(api.createIssue(fields, sig())).resolves.toBe('GG-77');
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: 'https://acme.atlassian.net/rest/api/3/issue',
      body: { fields },
    });
  });

  it('reads a Confluence page in storage format, through the Confluence gateway for a scoped token', async () => {
    const { api, calls } = setup((req) => {
      if (req.url === 'https://acme.atlassian.net/_edge/tenant_info') return json({ cloudId: 'c-1' });
      if (req.url.startsWith('https://acme.atlassian.net/')) return json({}, 401);
      return json({ id: '123', title: 'RFC', body: { storage: { value: '<p>Status: Draft</p>' } } });
    });
    await expect(api.confluencePage('123', sig())).resolves.toEqual({
      id: '123',
      title: 'RFC',
      storage: '<p>Status: Draft</p>',
    });
    expect(calls[0]?.url).toBe('https://acme.atlassian.net/wiki/api/v2/pages/123?body-format=storage');
    expect(calls.at(-1)?.url).toBe(
      'https://api.atlassian.com/ex/confluence/c-1/wiki/api/v2/pages/123?body-format=storage',
    );
  });
});
