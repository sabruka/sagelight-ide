// A Jira Cloud stand-in for e2e runs: the app is pointed at it with SAGELIGHT_FAKE_JIRA_API, so no run reaches a real
// Jira. Tests seed `issues` and `transitions`, and read `requests` to see what the app sent.

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

export interface FakeIssue {
  key: string;
  summary: string;
  status: string;
  category: 'new' | 'indeterminate' | 'done';
  assignee: { accountId: string; displayName: string } | null;
  sprint: { name: string; state: string } | null;
  flagged: boolean;
  development: string | null;
  updated: string;
  /** Planning: the epic it belongs to, its labels, its type and its description (ADF). */
  parent?: string;
  labels?: string[];
  issuetype?: string;
  description?: unknown;
}

/** A Confluence page, by id, for Planning's RFC reads. */
export interface FakePage {
  title: string;
  /** The body in storage format. */
  storage: string;
}

export interface FakeJira {
  url: string;
  issues: Map<string, FakeIssue>;
  requests: { method: string; path: string; body: unknown }[];
  /** While set, every route answers this status. */
  failWith: number | null;
  /** While set, every route waits for it before it answers: what a slow Jira looks like. */
  held: Promise<void> | null;
  transitions: Map<string, { id: string; name: string; to: string }[]>;
  pages: Map<string, FakePage>;
  close(): Promise<void>;
}

const OWNER = { accountId: 'acct-owner', displayName: 'Owner Invented' };
const EXTRA_ASSIGNEES = [
  { accountId: 'acct-ana', displayName: 'Ana Ortiz' },
  { accountId: 'acct-sam', displayName: 'Sam Quinn' },
];
const FIELDS = [
  { id: 'customfield_10020', name: 'Sprint', schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint' } },
  {
    id: 'customfield_10000',
    name: 'Development',
    schema: { custom: 'com.atlassian.jira.plugins.jira-development-integration-plugin:devsummarycf' },
  },
  {
    id: 'customfield_10021',
    name: 'Flagged',
    schema: { custom: 'com.atlassian.jira.plugin.system.customfieldtypes:multicheckboxes' },
  },
];

const CATEGORY_NAME = { new: 'To Do', indeterminate: 'In Progress', done: 'Done' } as const;

/** The status category a status name belongs to in this fake: what a transition's `to` lands in. */
const categoryOf = (status: string): FakeIssue['category'] =>
  /done|closed|won't do|resolved/i.test(status)
    ? 'done'
    : /to do|backlog|icebox|open/i.test(status)
      ? 'new'
      : 'indeterminate';

function rawIssue(issue: FakeIssue) {
  return {
    key: issue.key,
    fields: {
      summary: issue.summary,
      status: {
        name: issue.status,
        statusCategory: { key: issue.category, name: CATEGORY_NAME[issue.category] },
      },
      assignee: issue.assignee,
      customfield_10020: issue.sprint ? [{ name: issue.sprint.name, state: issue.sprint.state }] : null,
      customfield_10021: issue.flagged ? [{ value: 'Impediment' }] : null,
      customfield_10000: issue.development
        ? {
            json: JSON.stringify({ cachedValue: { summary: { pullrequest: { overall: { details: {} } } } } }),
            summary: issue.development,
          }
        : null,
      updated: issue.updated,
      labels: issue.labels ?? [],
      issuetype: { name: issue.issuetype ?? 'Task' },
      description: issue.description ?? null,
      parent: issue.parent ? { key: issue.parent } : null,
    },
  };
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(text ? JSON.parse(text) : null);
      } catch {
        resolve(text);
      }
    });
  });
}

export async function startFakeJira(): Promise<FakeJira> {
  const issues = new Map<string, FakeIssue>();
  const transitions = new Map<string, { id: string; name: string; to: string }[]>();
  const requests: FakeJira['requests'] = [];
  const pages = new Map<string, FakePage>();
  const fake: FakeJira = {
    url: '',
    issues,
    requests,
    failWith: null,
    held: null,
    transitions,
    pages,
    close: async () => {},
  };

  const send = (res: ServerResponse, status: number, body?: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };

  const searchIssues = (jql: string): FakeIssue[] => {
    // Planning: an epic's children, epics by text, and the probe of a project before a create.
    const parent = /^parent\s*=\s*([A-Z][A-Z0-9_]*-\d+)/i.exec(jql);
    if (parent) return [...issues.values()].filter((issue) => issue.parent === parent[1]?.toUpperCase());
    const epics = /^issuetype\s*=\s*Epic\s+AND\s+text\s*~\s*"([^"]*)"/i.exec(jql);
    if (epics) {
      const words = (epics[1] ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      return [...issues.values()].filter(
        (issue) => issue.issuetype === 'Epic' && words.some((word) => issue.summary.toLowerCase().includes(word)),
      );
    }
    const project = /^project\s*=\s*"([^"]*)"/i.exec(jql);
    if (project) return [...issues.values()].filter((issue) => issue.key.startsWith(`${project[1]}-`)).slice(0, 1);
    const keys = /key\s+in\s*\(([^)]*)\)/i.exec(jql);
    if (keys) {
      const wanted = [...(keys[1] ?? '').matchAll(/[A-Za-z][A-Za-z0-9_]*-\d+/g)].map((match) => match[0].toUpperCase());
      return wanted.flatMap((key) => issues.get(key) ?? []);
    }
    // The sprint board: everything with an assignee, plus two teammates' tickets.
    const assigned = [...issues.values()].filter((issue) => issue.assignee);
    const extra = EXTRA_ASSIGNEES.map<FakeIssue>((assignee) => ({
      key: `TEAM-${assignee.accountId.slice(5).toUpperCase()}`,
      summary: `${assignee.displayName}'s ticket`,
      status: 'In Progress',
      category: 'indeterminate',
      assignee,
      sprint: { name: 'Sprint 1', state: 'active' },
      flagged: false,
      development: null,
      updated: '2026-12-07T09:00:00.000Z',
    }));
    return [...assigned, ...extra];
  };

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const method = req.method ?? 'GET';
      const body = await readBody(req);
      requests.push({ method, path: url.pathname, body });
      if (fake.held) await fake.held;
      if (fake.failWith !== null) return send(res, fake.failWith, { errorMessages: ['Failing on purpose.'] });

      const path = url.pathname;
      if (method === 'GET' && path === '/rest/api/3/myself') return send(res, 200, OWNER);
      if (method === 'GET' && path === '/rest/api/3/field') return send(res, 200, FIELDS);
      if (method === 'POST' && path === '/rest/api/3/search/jql') {
        const jql = String((body as { jql?: unknown } | null)?.jql ?? '');
        return send(res, 200, { issues: searchIssues(jql).map(rawIssue) });
      }
      if (method === 'POST' && path === '/rest/api/3/issue') {
        const fields = (body as { fields?: Record<string, unknown> } | null)?.fields ?? {};
        const projectKey = String((fields['project'] as { key?: unknown } | undefined)?.key ?? '');
        if (!/^[A-Z][A-Z0-9_]*$/.test(projectKey)) {
          return send(res, 400, {
            errors: { project: `The value '${projectKey}' does not exist for the field 'project'.` },
          });
        }
        const numbers = [...issues.keys()]
          .filter((key) => key.startsWith(`${projectKey}-`))
          .map((key) => Number(key.split('-')[1]));
        const key = `${projectKey}-${Math.max(900, ...numbers) + 1}`;
        issues.set(key, {
          key,
          summary: String(fields['summary'] ?? ''),
          status: 'To Do',
          category: 'new',
          assignee: null,
          sprint: null,
          flagged: false,
          development: null,
          updated: '2026-12-10T09:00:00.000Z',
          issuetype: String((fields['issuetype'] as { name?: unknown } | undefined)?.name ?? 'Task'),
        });
        return send(res, 201, { id: '10001', key });
      }
      const single = /^\/rest\/api\/3\/issue\/([^/]+)$/.exec(path);
      if (method === 'GET' && single) {
        const issue = issues.get(decodeURIComponent(single[1] ?? '').toUpperCase());
        if (!issue)
          return send(res, 404, { errorMessages: ['Issue does not exist or you do not have permission to see it.'] });
        return send(res, 200, rawIssue(issue));
      }
      const page = /^\/wiki\/api\/v2\/pages\/([^/]+)$/.exec(path);
      if (method === 'GET' && page) {
        const id = decodeURIComponent(page[1] ?? '');
        const found = pages.get(id);
        if (!found) return send(res, 404, { errors: [{ title: 'Page not found' }] });
        return send(res, 200, { id, title: found.title, body: { storage: { value: found.storage } } });
      }
      const issuePath = /^\/rest\/api\/3\/issue\/([^/]+)\/(transitions|assignee|comment)$/.exec(path);
      if (issuePath) {
        const key = decodeURIComponent(issuePath[1] ?? '').toUpperCase();
        const issue = issues.get(key);
        if (!issue)
          return send(res, 404, { errorMessages: ['Issue does not exist or you do not have permission to see it.'] });
        const available = transitions.get(key) ?? [];
        if (method === 'GET' && issuePath[2] === 'transitions') {
          return send(res, 200, {
            transitions: available.map((t) => ({
              id: t.id,
              name: t.name,
              to: { name: t.to, statusCategory: { key: categoryOf(t.to) } },
            })),
          });
        }
        if (method === 'POST' && issuePath[2] === 'transitions') {
          const id = (body as { transition?: { id?: unknown } } | null)?.transition?.id;
          const chosen = available.find((t) => t.id === id);
          if (!chosen) return send(res, 400, { errorMessages: ['No such transition.'] });
          issue.status = chosen.to;
          issue.category = categoryOf(chosen.to);
          return send(res, 204);
        }
        if (method === 'PUT' && issuePath[2] === 'assignee') {
          // `{"accountId": null}` unassigns it.
          const accountId = (body as { accountId?: unknown } | null)?.accountId;
          const known = [OWNER, ...EXTRA_ASSIGNEES].find((user) => user.accountId === accountId);
          issue.assignee = known ?? (typeof accountId === 'string' ? { accountId, displayName: accountId } : null);
          return send(res, 204);
        }
        if (method === 'POST' && issuePath[2] === 'comment') return send(res, 201, { id: '1' });
      }
      return send(res, 404, { errorMessages: [`The fake Jira has no ${method} ${path}.`] });
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('The fake Jira did not bind a port.');

  fake.url = `http://127.0.0.1:${address.port}`;
  fake.close = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  return fake;
}
