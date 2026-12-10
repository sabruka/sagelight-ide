import { z } from 'zod';
import type { JiraConnection } from '@shared/domain';

export interface JiraCredentials {
  site: string;
  email: string;
  token: string;
}

/** Not configured, offline, timed out, or Jira refused the credentials or throttled us: the caller falls back to Claude. */
export class JiraUnavailable extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'JiraUnavailable';
  }
}

/** Jira understood the request and said no (other 4xx, or an answer we cannot read): show its words, never fall back. */
export class JiraRejected extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'JiraRejected';
  }
}

export interface JiraUser {
  accountId: string;
  displayName: string;
}
export interface JiraField {
  id: string;
  name: string;
  /** `schema.custom`, null for system fields. */
  custom: string | null;
}
export interface JiraRawIssue {
  key: string;
  fields: Record<string, unknown>;
}
/** A Confluence page with its body in storage format (XHTML). */
export interface ConfluencePage {
  id: string;
  title: string;
  storage: string;
}
export interface JiraTransition {
  id: string;
  name: string;
  to: { name: string; category: 'new' | 'indeterminate' | 'done' | null };
  /** Allowed Resolution names on this transition's screen, [] when none. */
  resolutions: readonly string[];
}

export interface JiraApiDeps {
  credentials: () => JiraCredentials | null;
  fetch?: typeof fetch;
  /** e2e only (SAGELIGHT_FAKE_JIRA_API): every request goes here; no scoped-token retry. */
  baseUrl?: string;
  timeoutMs?: number;
}

export const JIRA_TIMEOUT_MS = 15_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const API = '/rest/api/3';
const WIKI = '/wiki/api/v2';
/** Scoped tokens reach each product through its own gateway path. */
const GATEWAY = 'https://api.atlassian.com/ex';
type Product = 'jira' | 'confluence';

type TokenKind = 'unknown' | 'site' | 'scoped';

interface State {
  key: string;
  kind: TokenKind;
  cloudId: string | null;
  myself: JiraUser | null;
  fields: readonly JiraField[] | null;
}

const userSchema = z.object({ accountId: z.string(), displayName: z.string() });
const fieldsSchema = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    schema: z.object({ custom: z.string().optional() }).optional(),
  }),
);
const searchSchema = z.object({
  issues: z.array(z.object({ key: z.string(), fields: z.record(z.string(), z.unknown()).default({}) })),
  nextPageToken: z.string().nullish(),
});
const transitionsSchema = z.object({
  transitions: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      to: z.object({ name: z.string(), statusCategory: z.object({ key: z.string() }).optional() }),
      fields: z
        .object({
          resolution: z.object({ allowedValues: z.array(z.object({ name: z.string() })).optional() }).optional(),
        })
        .optional(),
    }),
  ),
});
const tenantSchema = z.object({ cloudId: z.string() });
const issueSchema = z.object({ key: z.string(), fields: z.record(z.string(), z.unknown()).default({}) });
const createdSchema = z.object({ key: z.string() });
const pageSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.object({ storage: z.object({ value: z.string() }).optional() }).optional(),
});
const errorBodySchema = z.object({
  errorMessages: z.array(z.string()).optional(),
  errors: z.record(z.string(), z.string()).optional(),
});

/** Only an answer that shows the site accepted (or judged) our credentials tells us the token is a site token. */
const provesCredentials = (status: number): boolean =>
  (status >= 200 && status < 300) || (status >= 400 && status < 500 && ![401, 403, 429].includes(status));

const CATEGORIES = ['new', 'indeterminate', 'done'] as const;

/** Replaces the token and its Basic encoding with a mask, so no message can carry a credential. */
function redact(message: string, token: string, basic: string): string {
  let out = message;
  for (const secret of [basic, token]) if (secret) out = out.split(secret).join('•••');
  return out;
}

export class JiraApi {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private state: State | null = null;

  constructor(private readonly deps: JiraApiDeps) {
    this.fetchFn = deps.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = deps.timeoutMs ?? JIRA_TIMEOUT_MS;
  }

  configured(): boolean {
    return this.deps.credentials() !== null;
  }

  site(): string | null {
    return this.deps.credentials()?.site ?? null;
  }

  /** True when `url`'s origin, lowercased, is the configured site. */
  handles(url: string): boolean {
    const site = this.site();
    if (!site) return false;
    try {
      return new URL(url).origin.toLowerCase() === site.toLowerCase();
    } catch {
      return false;
    }
  }

  async myself(signal: AbortSignal): Promise<JiraUser> {
    const state = this.stateFor(this.requireCredentials());
    if (state.myself) return state.myself;
    const user = await this.fetchMyself(signal);
    if (this.state === state) state.myself = user;
    return user;
  }

  async testConnection(signal: AbortSignal): Promise<JiraConnection> {
    if (!this.configured()) return { ok: false, message: 'Set the site, email and token first.' };
    try {
      const user = await this.fetchMyself(signal);
      return { ok: true, displayName: user.displayName };
    } catch (err) {
      if (signal.aborted) return { ok: false, message: 'Cancelled.' };
      if (err instanceof JiraUnavailable && err.status === 401) {
        return {
          ok: false,
          message:
            'Jira refused this email and token (401). If your organization blocks API tokens, Sagelight keeps using Claude.',
        };
      }
      return { ok: false, message: err instanceof Error ? err.message : 'Jira did not answer.' };
    }
  }

  async fields(signal: AbortSignal): Promise<readonly JiraField[]> {
    const state = this.stateFor(this.requireCredentials());
    if (state.fields) return state.fields;
    const raw = await this.request('GET', `${API}/field`, signal, fieldsSchema);
    const fields = raw.map((f) => ({ id: f.id, name: f.name, custom: f.schema?.custom ?? null }));
    if (this.state === state) state.fields = fields;
    return fields;
  }

  async search(jql: string, fields: readonly string[], signal: AbortSignal): Promise<JiraRawIssue[]> {
    const out: JiraRawIssue[] = [];
    let nextPageToken: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const body: Record<string, unknown> = { jql, fields, maxResults: PAGE_SIZE };
      if (nextPageToken) body['nextPageToken'] = nextPageToken;
      const res = await this.request('POST', `${API}/search/jql`, signal, searchSchema, body);
      out.push(...res.issues);
      if (!res.nextPageToken) break;
      nextPageToken = res.nextPageToken;
    }
    return out;
  }

  /** The first `max` issues the JQL finds, in its order: one page, no more. */
  async searchFirst(jql: string, fields: readonly string[], max: number, signal: AbortSignal): Promise<JiraRawIssue[]> {
    const body = { jql, fields, maxResults: Math.min(Math.max(1, max), PAGE_SIZE) };
    const res = await this.request('POST', `${API}/search/jql`, signal, searchSchema, body);
    return res.issues.slice(0, max);
  }

  async issue(key: string, fields: readonly string[], signal: AbortSignal): Promise<JiraRawIssue> {
    const query = fields.length > 0 ? `?fields=${fields.map(encodeURIComponent).join(',')}` : '';
    return this.request('GET', `${API}/issue/${encodeURIComponent(key)}${query}`, signal, issueSchema);
  }

  /** Creates an issue with these fields (project, issuetype, summary…). Resolves with its key. */
  async createIssue(fields: Record<string, unknown>, signal: AbortSignal): Promise<string> {
    const res = await this.request('POST', `${API}/issue`, signal, createdSchema, { fields });
    return res.key;
  }

  /** A Confluence page on the same site, with its body in storage format. */
  async confluencePage(id: string, signal: AbortSignal): Promise<ConfluencePage> {
    const path = `${WIKI}/pages/${encodeURIComponent(id)}?body-format=storage`;
    const page = await this.request('GET', path, signal, pageSchema, undefined, 'confluence');
    return { id: page.id, title: page.title, storage: page.body?.storage?.value ?? '' };
  }

  async transitions(key: string, signal: AbortSignal): Promise<JiraTransition[]> {
    const res = await this.request(
      'GET',
      `${API}/issue/${encodeURIComponent(key)}/transitions?expand=transitions.fields`,
      signal,
      transitionsSchema,
    );
    return res.transitions.map((t) => {
      const cat = t.to.statusCategory?.key;
      return {
        id: t.id,
        name: t.name,
        to: { name: t.to.name, category: CATEGORIES.find((c) => c === cat) ?? null },
        resolutions: (t.fields?.resolution?.allowedValues ?? []).map((v) => v.name),
      };
    });
  }

  async transition(key: string, id: string, signal: AbortSignal, resolution?: string): Promise<void> {
    const body: Record<string, unknown> = { transition: { id } };
    if (resolution) body['fields'] = { resolution: { name: resolution } };
    await this.request('POST', `${API}/issue/${encodeURIComponent(key)}/transitions`, signal, null, body);
  }

  /** A null accountId clears the assignee. */
  async assign(key: string, accountId: string | null, signal: AbortSignal): Promise<void> {
    await this.request('PUT', `${API}/issue/${encodeURIComponent(key)}/assignee`, signal, null, { accountId });
  }

  async comment(key: string, text: string, signal: AbortSignal): Promise<void> {
    const content: unknown[] = [];
    text.split('\n').forEach((line, i) => {
      if (i > 0) content.push({ type: 'hardBreak' });
      if (line) content.push({ type: 'text', text: line });
    });
    const body = { body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content }] } };
    await this.request('POST', `${API}/issue/${encodeURIComponent(key)}/comment`, signal, null, body);
  }

  // ---------- internals ----------

  private fetchMyself(signal: AbortSignal): Promise<JiraUser> {
    return this.request('GET', `${API}/myself`, signal, userSchema);
  }

  private requireCredentials(): JiraCredentials {
    const creds = this.deps.credentials();
    if (!creds) throw new JiraUnavailable('Jira is not configured');
    return creds;
  }

  /** Caches and the token kind live only as long as the site, email and token stay the same. */
  private stateFor(creds: JiraCredentials): State {
    const key = `${creds.site}|${creds.email}|${creds.token}`;
    if (this.state?.key !== key) {
      this.state = { key, kind: 'unknown', cloudId: null, myself: null, fields: null };
    }
    return this.state;
  }

  private async request<T>(
    method: string,
    path: string,
    signal: AbortSignal,
    schema: z.ZodType<T> | null,
    body?: unknown,
    product: Product = 'jira',
  ): Promise<T> {
    const creds = this.requireCredentials();
    const state = this.stateFor(creds);
    const basic = btoa(`${creds.email}:${creds.token}`);
    const fail = (message: string): string => redact(message, creds.token, basic);
    const send = async (url: string, withAuth: boolean, verb: string, payload?: unknown): Promise<Response> => {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (withAuth) headers['Authorization'] = `Basic ${basic}`;
      if (payload !== undefined) headers['Content-Type'] = 'application/json';
      try {
        return await this.fetchFn(url, {
          method: verb,
          headers,
          body: payload === undefined ? undefined : JSON.stringify(payload),
          signal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
        });
      } catch (err) {
        if (signal.aborted) throw signal.reason;
        const what = err instanceof Error ? err.message : 'request failed';
        throw new JiraUnavailable(fail(`Could not reach Jira: ${what}`));
      }
    };

    const { baseUrl } = this.deps;
    let res: Response;
    try {
      if (baseUrl) {
        res = await send(`${baseUrl}${path}`, true, method, body);
      } else if (state.kind === 'scoped' && state.cloudId) {
        res = await send(`${GATEWAY}/${product}/${state.cloudId}${path}`, true, method, body);
      } else {
        res = await send(`${creds.site}${path}`, true, method, body);
        if (res.status === 401 && state.kind === 'unknown') {
          const cloudId = await this.tenantCloudId(creds.site, send, signal);
          if (cloudId) {
            const retry = await send(`${GATEWAY}/${product}/${cloudId}${path}`, true, method, body);
            if (retry.status !== 401) {
              state.kind = 'scoped';
              state.cloudId = cloudId;
            }
            res = retry;
          }
        } else if (state.kind === 'unknown' && provesCredentials(res.status)) {
          state.kind = 'site';
        }
      }
      return await this.interpret(res, schema, fail, signal);
    } catch (err) {
      if (signal.aborted && !(err instanceof JiraUnavailable) && !(err instanceof JiraRejected)) throw signal.reason;
      throw err;
    }
  }

  private async tenantCloudId(
    site: string,
    send: (url: string, withAuth: boolean, verb: string) => Promise<Response>,
    signal: AbortSignal,
  ): Promise<string | null> {
    try {
      const res = await send(`${site}/_edge/tenant_info`, false, 'GET');
      if (!res.ok) return null;
      const parsed = tenantSchema.safeParse(await res.json());
      return parsed.success ? parsed.data.cloudId : null;
    } catch {
      if (signal.aborted) throw signal.reason;
      return null;
    }
  }

  private async interpret<T>(
    res: Response,
    schema: z.ZodType<T> | null,
    fail: (m: string) => string,
    signal: AbortSignal,
  ): Promise<T> {
    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      if (signal.aborted) throw signal.reason;
      throw new JiraUnavailable(fail(`Could not read Jira's answer: ${err instanceof Error ? err.message : 'failed'}`));
    }
    const { status } = res;
    if (status >= 200 && status < 300) {
      if (!schema) return undefined as T;
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        throw new JiraRejected('Jira answered in an unexpected shape', status);
      }
      const parsed = schema.safeParse(data);
      if (!parsed.success) throw new JiraRejected('Jira answered in an unexpected shape', status);
      return parsed.data;
    }
    if (status === 401 || status === 403 || status === 429 || status >= 500) {
      throw new JiraUnavailable(fail(`Jira answered ${status}`), status);
    }
    throw new JiraRejected(fail(this.errorWords(text, status)), status);
  }

  private errorWords(text: string, status: number): string {
    try {
      const parsed = errorBodySchema.safeParse(JSON.parse(text));
      if (parsed.success) {
        const words = [...(parsed.data.errorMessages ?? []), ...Object.values(parsed.data.errors ?? {})].filter(
          Boolean,
        );
        if (words.length > 0) return words.join(' ');
      }
    } catch {
      // fall through to the status
    }
    return `Jira answered ${status}`;
  }
}
