import type { IntakeItem } from '@shared/domain';
import type { StatusTranslations } from '@shared/statuses';
import { jiraItem, type JiraIssue } from '../claude/claude-jira-source';
import type { ApiIssue } from './jira-api-reader';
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
