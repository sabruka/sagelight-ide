import type { IntakeItem, ItemId } from '@shared/domain';
import type { StatusTranslations } from '@shared/statuses';
import { JIRA_KEY, type JiraMetadata } from '../../domain/metadata';
import type { KnownItemRefresher } from '../../domain/ports';
import { jiraItem, type JiraIssue } from '../claude/claude-jira-source';
import { JiraRejected, JiraUnavailable, type JiraApi } from './jira-api';
import type { ApiIssue, JiraApiReader } from './jira-api-reader';
import type { JiraFallbacks } from './jira-fallbacks';
import { READY_LIMIT, settled } from './jira-rules';

/** What Intake knows of a ticket's row that the API cannot say. */
export interface RowContext {
  /** Found as ready to pick up: unassigned in the open sprint's first column. */
  ready: boolean;
  /** The row's existing one-liner (Claude wrote it), null when it has none. */
  summary: string | null;
  /** The owner added the ticket by hand. */
  added: boolean;
  /** The owner worked on the ticket. */
  worked: boolean;
}

/** An API-read ticket as an Intake item, by the rules `ClaudeJiraSource` applies to the scout's answer. */
export function apiItem(issue: ApiIssue, context: Pick<RowContext, 'ready' | 'summary'>): IntakeItem {
  const assignment = context.ready && issue.assignee === null ? 'unassigned' : 'assigned';
  const fields: JiraIssue = {
    key: issue.key,
    siteUrl: issue.siteUrl,
    title: issue.title,
    summary: context.summary || issue.excerpt || '',
    status: issue.status,
    statusCategory: issue.statusCategory,
    issueType: issue.issueType,
    priority: issue.priority,
    sprint: null,
    due: issue.due,
    updated: issue.updated,
    assignment,
  };
  // Sprint membership follows the owner's query: tickets they hold, and ready ones still unassigned (found in the open sprint).
  const inSprint = issue.heldByOwner || assignment === 'unassigned';
  return jiraItem(fields, inSprint ? issue.activeSprint : null, {
    flagged: issue.flagged,
    merged: issue.merged,
    assignedTo: issue.assignee && !issue.heldByOwner ? issue.assignee.displayName : null,
    noAssignee: issue.assignee === null,
  });
}

/** Whether the row still belongs in Intake: added ones always, others unless settled or held by someone else. */
export function keepsRow(
  issue: ApiIssue,
  context: Pick<RowContext, 'added' | 'worked'>,
  translations: StatusTranslations,
): boolean {
  if (context.added) return true;
  if (settled(issue.status, issue.statusCategory, translations)) return false;
  return context.worked || issue.assignee === null || issue.heldByOwner;
}

/** A ticket a search found, with what the search alone says of it. */
export interface FoundTicket {
  key: string;
  ready: boolean;
  summary: string | null;
  added: boolean;
  worked: boolean;
}

/** What ClaudeJiraSource needs from the API side; JiraRows implements it, tests fake it. */
export interface ApiRows {
  handles(item: IntakeItem): boolean;
  onSite(url: string): boolean;
  refresh(items: readonly IntakeItem[], signal: AbortSignal): Promise<ReadonlyMap<ItemId, IntakeItem | null>>;
  /** Why the API could not serve the latest read, as a line for the chip; null when it did. */
  notice(): string | null;
  /** Whether the API answers now, so the scout only has to find tickets. */
  ready(signal: AbortSignal): Promise<boolean>;
  /** The found tickets as Intake items, read in one pass; the ones whose reason to be in Intake is gone are left out. */
  build(found: readonly FoundTicket[], signal: AbortSignal): Promise<IntakeItem[]>;
}

export interface JiraRowsDeps {
  api: JiraApi;
  reader: JiraApiReader;
  fallbacks: JiraFallbacks;
  translations: () => StatusTranslations;
  addedKeys: () => readonly string[];
  workedKeys: () => readonly string[];
  /** Where a failure the fallback does not cover is logged; console.warn by default. */
  log?: (line: string) => void;
}

/** Intake's Jira rows, read through the REST API: the free refresh's known-row refresher and the row's refresh. */
export class JiraRows implements ApiRows, KnownItemRefresher {
  readonly sourceId = 'jira';

  private readonly failures = new Set<string>();

  constructor(private readonly deps: JiraRowsDeps) {}

  available(): boolean {
    return this.deps.api.configured();
  }

  handles(item: IntakeItem): boolean {
    return item.kind === 'jira' && JIRA_KEY.test(item.externalId) && this.deps.api.handles(item.url);
  }

  onSite(url: string): boolean {
    return this.deps.api.handles(url);
  }

  notice(): string | null {
    return this.deps.fallbacks.notice();
  }

  /** Each distinct message once per session: the service swallows the failure, so a 5-minute refresh must not spam. */
  private logFailure(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    if (this.failures.has(message)) return;
    this.failures.add(message);
    (this.deps.log ?? ((line: string) => console.warn(line)))(`[jira] refresh failed: ${message}`);
  }

  async ready(signal: AbortSignal): Promise<boolean> {
    if (!this.deps.api.configured()) return false;
    try {
      await this.deps.api.myself(signal);
      this.deps.fallbacks.succeeded();
      return true;
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      if (error instanceof JiraUnavailable) this.deps.fallbacks.record(error.message);
      else if (error instanceof JiraRejected) this.logFailure(error);
      else throw error;
      return false;
    }
  }

  async build(found: readonly FoundTicket[], signal: AbortSignal): Promise<IntakeItem[]> {
    const issues = await this.read(
      found.map((ticket) => ticket.key),
      signal,
    );
    const translations = this.deps.translations();
    const items: IntakeItem[] = [];
    let ready = 0;
    for (const ticket of found) {
      const issue = issues.get(ticket.key);
      // keepsRow drops an Icebox ticket (settled) unless the owner added it; a moved ticket's key is gone.
      if (!issue || issue.key !== ticket.key || !keepsRow(issue, ticket, translations)) continue;
      const item = apiItem(issue, ticket);
      if ((item.metadata as JiraMetadata).assignment === 'unassigned') {
        if (ready === READY_LIMIT) continue;
        ready += 1;
      }
      items.push(item);
    }
    return items;
  }

  /**
   * "Add a Ticket/PR": one ticket by key, read through the API alone (never Claude), as its Intake row. Rejects when
   * the API is not set up, or when Jira has no such ticket the owner can see.
   */
  async lookup(key: string, signal: AbortSignal): Promise<IntakeItem> {
    if (!this.deps.api.configured()) throw new Error('Adding a Jira ticket requires Jira API setup (Settings → Jira).');
    const issue = (await this.read([key], signal)).get(key);
    if (!issue) throw new Error(`Jira has no ${key}, or you cannot see it.`);
    return apiItem(issue, { ready: false, summary: null });
  }

  async refresh(items: readonly IntakeItem[], signal: AbortSignal): Promise<ReadonlyMap<ItemId, IntakeItem | null>> {
    const handled = items.filter((item) => this.handles(item));
    const issues = await this.read(
      handled.map((item) => item.externalId),
      signal,
    );
    const added = new Set(this.deps.addedKeys());
    const worked = new Set(this.deps.workedKeys());
    const translations = this.deps.translations();
    const result = new Map<ItemId, IntakeItem | null>();
    for (const item of handled) {
      const issue = issues.get(item.externalId);
      // A moved ticket comes back under its new key: this row's key is gone.
      const found = issue && issue.key === item.externalId ? issue : null;
      const context = { added: added.has(item.externalId), worked: worked.has(item.externalId) };
      const fresh =
        found && keepsRow(found, context, translations)
          ? apiItem(found, {
              ready: (item.metadata as JiraMetadata).assignment === 'unassigned',
              summary: item.summary,
            })
          : null;
      result.set(item.id, fresh?.id === item.id ? fresh : null);
    }
    return result;
  }

  /** One read; an unavailable API is recorded for the chip, any other failure but the caller's abort logged once. */
  private async read(keys: readonly string[], signal: AbortSignal): Promise<ReadonlyMap<string, ApiIssue>> {
    let issues: ReadonlyMap<string, ApiIssue>;
    try {
      issues = await this.deps.reader.read(keys, signal);
    } catch (error) {
      if (error instanceof JiraUnavailable) this.deps.fallbacks.record(error.message);
      else if (!signal.aborted) this.logFailure(error);
      throw error;
    }
    this.deps.fallbacks.succeeded();
    return issues;
  }
}
