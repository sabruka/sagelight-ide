import type { EpicFacts, EpicMatch, EpicTicket, RfcFacts, StatusCategory } from '@shared/planning';
import { confluencePageId, keepLinks } from '@shared/planning-links';
import { JiraUnavailable, type JiraApi, type JiraRawIssue } from '../jira/jira-api';
import { customFields } from '../jira/jira-api-reader';
import { documentStatus, storageLinks, storageToText } from './doc-status';

const MATCHES = 10;
const CHILD_FIELDS = ['summary', 'status', 'labels'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

function status(fields: Record<string, unknown>): { status: string; category: StatusCategory | null } {
  const raw = fields['status'];
  if (!isRecord(raw)) return { status: '', category: null };
  const key = isRecord(raw['statusCategory']) ? raw['statusCategory']['key'] : null;
  const category = key === 'new' || key === 'indeterminate' || key === 'done' ? key : null;
  return { status: text(raw['name']), category };
}

const labels = (fields: Record<string, unknown>): string[] =>
  Array.isArray(fields['labels']) ? fields['labels'].filter((l): l is string => typeof l === 'string') : [];

const flaggedValue = (value: unknown): boolean =>
  Array.isArray(value) ? value.length > 0 : value != null && value !== '' && value !== false;

/** Every link in an Atlassian Document Format description: link marks, smart cards, and bare URLs in its text. */
export function adfLinks(description: unknown): string[] {
  const out: string[] = [];
  const add = (raw: unknown) => {
    const url = typeof raw === 'string' ? raw.trim().replace(/[.,;:]+$/, '') : '';
    if (/^https?:\/\//i.test(url) && !out.includes(url)) out.push(url);
  };
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!isRecord(node)) return;
    if (node['type'] === 'text') {
      for (const match of text(node['text']).matchAll(/https?:\/\/[^\s<>"')\]]+/gi)) add(match[0]);
      if (Array.isArray(node['marks'])) {
        for (const mark of node['marks']) if (isRecord(mark) && isRecord(mark['attrs'])) add(mark['attrs']['href']);
      }
    }
    if (isRecord(node['attrs'])) add(node['attrs']['url']);
    walk(node['content']);
  };
  if (typeof description === 'string') {
    for (const match of description.matchAll(/https?:\/\/[^\s<>"')\]]+/gi)) add(match[0]);
  } else walk(description);
  return keepLinks(out);
}

/** Strips what JQL text search reads as syntax, and the quotes and backslashes that would end the string. */
export const jqlText = (query: string): string =>
  query
    .replace(/[\\"+\-&|!(){}[\]^~*?:/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Planning's reads and its one write through the Jira and Confluence REST APIs. Rejects as JiraApi does. */
export class ApiPlanningReader {
  constructor(private readonly api: JiraApi) {}

  available(): boolean {
    return this.api.configured();
  }

  async readEpic(key: string, signal: AbortSignal): Promise<EpicFacts> {
    const fields = await this.api.fields(signal);
    const flaggedId = customFields(fields).flagged;
    const asked = ['summary', 'status', 'labels', 'description', ...(flaggedId ? [flaggedId] : [])];
    const epic = await this.api.issue(key, asked, signal);
    const children = await this.api.search(`parent = ${epic.key} ORDER BY created ASC`, CHILD_FIELDS, signal);
    const f = epic.fields;
    return {
      key: epic.key,
      summary: text(f['summary']) || epic.key,
      ...status(f),
      flagged: flaggedId ? flaggedValue(f[flaggedId]) : false,
      links: adfLinks(f['description']),
      children: children.map(ticketOf),
    };
  }

  async searchEpics(query: string, signal: AbortSignal): Promise<EpicMatch[]> {
    const words = jqlText(query);
    if (words === '') return [];
    const found = await this.api.searchFirst(
      `issuetype = Epic AND text ~ "${words}" ORDER BY updated DESC`,
      ['summary'],
      MATCHES,
      signal,
    );
    return found.map((issue) => ({ key: issue.key, summary: text(issue.fields['summary']) || issue.key }));
  }

  /** One uncached read in the project: Jira answering it says the API is up, and refusing it says the project is wrong. */
  async probeProject(projectKey: string, signal: AbortSignal): Promise<void> {
    await this.api.searchFirst(`project = "${jqlText(projectKey)}"`, ['summary'], 1, signal);
  }

  async createEpic(input: { summary: string; projectKey: string }, signal: AbortSignal): Promise<EpicMatch> {
    const key = await this.api.createIssue(
      { project: { key: input.projectKey }, issuetype: { name: 'Epic' }, summary: input.summary },
      signal,
    );
    return { key, summary: input.summary };
  }

  /** The RFC page, on the configured site only: the token belongs to it. */
  async readRfc(url: string, signal: AbortSignal): Promise<RfcFacts> {
    if (!this.api.configured()) {
      throw new JiraUnavailable('Set the Jira site, email and token in Settings to read Confluence pages.');
    }
    if (!this.api.handles(url)) throw new Error(`The RFC is not on ${this.api.site()}, the site Sagelight can read.`);
    const id = confluencePageId(url);
    if (!id) throw new Error('That Confluence link has no page id. Open the page and copy its full address.');
    const page = await this.api.confluencePage(id, signal);
    return {
      title: page.title,
      status: documentStatus(storageToText(page.storage)),
      links: storageLinks(page.storage),
    };
  }
}

function ticketOf(issue: JiraRawIssue): EpicTicket {
  return {
    key: issue.key,
    summary: text(issue.fields['summary']),
    ...status(issue.fields),
    labels: labels(issue.fields),
  };
}
