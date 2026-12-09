import type { IntakeItem, ItemId } from '@shared/domain';
import type { StatusTranslations } from '@shared/statuses';
import { JIRA_KEY, type JiraMetadata } from '../../domain/metadata';
import type { KnownItemRefresher } from '../../domain/ports';
import { jiraItem, type JiraIssue } from '../claude/claude-jira-source';
import { JiraUnavailable, type JiraApi } from './jira-api';
import type { ApiIssue, JiraApiReader } from './jira-api-reader';
import type { JiraFallbacks } from './jira-fallbacks';
import { settled } from './jira-rules';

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

  async refresh(items: readonly IntakeItem[], signal: AbortSignal): Promise<ReadonlyMap<ItemId, IntakeItem | null>> {
    const handled = items.filter((item) => this.handles(item));
    let issues: ReadonlyMap<string, ApiIssue>;
    try {
      issues = await this.deps.reader.read(
        handled.map((item) => item.externalId),
        signal,
      );
    } catch (error) {
      if (error instanceof JiraUnavailable) this.deps.fallbacks.record(error.message);
      else if (!signal.aborted) this.logFailure(error);
      throw error;
    }
    this.deps.fallbacks.succeeded();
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
}
