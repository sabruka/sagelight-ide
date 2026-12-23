import { excerpt } from '../github/gh-source';
import { JiraRejected, JiraUnavailable, type JiraApi, type JiraField, type JiraRawIssue } from './jira-api';
import { OPEN_SPRINT } from './jira-rules';

export interface ApiIssue {
  key: string;
  siteUrl: string;
  title: string;
  status: string;
  statusCategory: 'to-do' | 'in-progress' | 'done' | null;
  /** The issue type's name (Story, Bug, Task…); null when Jira gives none. */
  issueType: string | null;
  priority: string | null;
  due: string | null;
  updated: string;
  assignee: { accountId: string; displayName: string } | null;
  heldByOwner: boolean;
  /** The active sprint's name, OPEN_SPRINT when it has none, null when no sprint is active. */
  activeSprint: string | null;
  flagged: boolean;
  merged: boolean;
  excerpt: string | null;
}

const BATCH = 100;
const STANDARD_FIELDS = ['summary', 'status', 'issuetype', 'assignee', 'priority', 'duedate', 'updated', 'description'];
const SPRINT_TYPE = 'com.pyxis.greenhopper.jira:gh-sprint';
const DEVELOPMENT_TYPE = 'com.atlassian.jira.plugins.jira-development-integration-plugin:devsummarycf';
const MULTICHECKBOX_TYPE = 'com.atlassian.jira.plugin.system.customfieldtypes:multicheckboxes';
const MISSING_KEY = /key '([A-Z][A-Z0-9_]*-\d+)'/g;

export interface CustomFields {
  sprint: string | null;
  development: string | null;
  flagged: string | null;
}

export function customFields(fields: readonly JiraField[]): CustomFields {
  const byType = (type: string): string | null => fields.find((f) => f.custom === type)?.id ?? null;
  const flagged = (f: JiraField): boolean => f.name.toLowerCase() === 'flagged';
  return {
    sprint: byType(SPRINT_TYPE),
    development: byType(DEVELOPMENT_TYPE),
    flagged: fields.find((f) => f.custom === MULTICHECKBOX_TYPE && flagged(f))?.id ?? fields.find(flagged)?.id ?? null,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

function category(fields: Record<string, unknown>): ApiIssue['statusCategory'] {
  const status = fields['status'];
  const key = isRecord(status) && isRecord(status['statusCategory']) ? status['statusCategory']['key'] : null;
  if (key === 'new') return 'to-do';
  if (key === 'indeterminate') return 'in-progress';
  if (key === 'done') return 'done';
  return null;
}

function activeSprint(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  const active = value.find((s) => isRecord(s) && s['state'] === 'active');
  if (!isRecord(active)) return null;
  return text(active['name']) ?? OPEN_SPRINT;
}

/** The text of the first paragraph of an Atlassian Document Format description. */
function firstParagraph(description: unknown): string | null {
  const leaves = (node: unknown): string => {
    if (!isRecord(node)) return '';
    if (node['type'] === 'text' && typeof node['text'] === 'string') return node['text'];
    return Array.isArray(node['content']) ? node['content'].map(leaves).join('') : '';
  };
  const find = (node: unknown): unknown => {
    if (!isRecord(node) || !Array.isArray(node['content'])) return null;
    for (const child of node['content']) {
      if (isRecord(child) && child['type'] === 'paragraph') return child;
      const nested = find(child);
      if (nested) return nested;
    }
    return null;
  };
  const paragraph = find(description);
  return paragraph ? leaves(paragraph) : null;
}

/** Reads Intake's Jira tickets through the API into the fields the scout builds today. */
export class JiraApiReader {
  constructor(private readonly api: JiraApi) {}

  /** The issues Jira returns; a key it does not return (deleted, moved, no permission) is absent. */
  async read(keys: readonly string[], signal: AbortSignal): Promise<ReadonlyMap<string, ApiIssue>> {
    const unique = [...new Set(keys)];
    const out = new Map<string, ApiIssue>();
    if (unique.length === 0) return out;
    const siteUrl = this.api.site();
    if (!siteUrl) throw new JiraUnavailable('Jira API not configured');
    const [me, fields] = await Promise.all([this.api.myself(signal), this.api.fields(signal)]);
    const custom = customFields(fields);
    const asked = [
      ...STANDARD_FIELDS,
      ...[custom.sprint, custom.development, custom.flagged].filter((id): id is string => id !== null),
    ];
    for (let i = 0; i < unique.length; i += BATCH) {
      const raw = await this.search(unique.slice(i, i + BATCH), asked, signal);
      for (const issue of raw) out.set(issue.key, this.issue(issue, siteUrl, me.accountId, custom));
    }
    return out;
  }

  private async search(keys: string[], asked: string[], signal: AbortSignal): Promise<JiraRawIssue[]> {
    try {
      return await this.api.search(`key in (${keys.join(', ')})`, asked, signal);
    } catch (err) {
      if (!(err instanceof JiraRejected) || err.status !== 400) throw err;
      // Jira refuses a whole search that names a key it does not know: drop those keys and ask again, once.
      const missing = new Set([...err.message.matchAll(MISSING_KEY)].map((m) => m[1]));
      if (missing.size === 0) throw err;
      const left = keys.filter((key) => !missing.has(key));
      if (left.length === 0) return [];
      return this.api.search(`key in (${left.join(', ')})`, asked, signal);
    }
  }

  private issue(raw: JiraRawIssue, siteUrl: string, myAccountId: string, custom: CustomFields): ApiIssue {
    const f = raw.fields;
    const user = f['assignee'];
    const assignee =
      isRecord(user) && typeof user['accountId'] === 'string' && typeof user['displayName'] === 'string'
        ? { accountId: user['accountId'], displayName: user['displayName'] }
        : null;
    const status = f['status'];
    const priority = f['priority'];
    const type = f['issuetype'];
    const development = custom.development ? f[custom.development] : null;
    const flagged = custom.flagged ? f[custom.flagged] : null;
    const paragraph = firstParagraph(f['description']);
    return {
      key: raw.key,
      siteUrl,
      title: text(f['summary']) ?? raw.key,
      status: isRecord(status) ? (text(status['name']) ?? '') : '',
      statusCategory: category(f),
      issueType: isRecord(type) ? text(type['name']) : null,
      priority: isRecord(priority) ? text(priority['name']) : null,
      due: text(f['duedate']),
      updated: text(f['updated']) ?? new Date(0).toISOString(),
      assignee,
      heldByOwner: assignee !== null && assignee.accountId === myAccountId,
      activeSprint: custom.sprint ? activeSprint(f[custom.sprint]) : null,
      flagged: Array.isArray(flagged) ? flagged.length > 0 : flagged != null && flagged !== '' && flagged !== false,
      merged: typeof development === 'string' && /pullrequest=\{[^}]*state=MERGED/.test(development),
      excerpt: paragraph === null ? null : excerpt(paragraph, 200),
    };
  }
}
