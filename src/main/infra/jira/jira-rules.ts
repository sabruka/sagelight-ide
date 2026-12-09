import { matchStatus, type StatusTranslations } from '@shared/statuses';
import type { JiraIssue } from '../claude/claude-jira-source';

/**
 * A sprint's first column can hold dozens of unassigned tickets (41 in the owner's live run, which took 87 s of the
 * 90 s budget). A short, priority-ordered list keeps the run fast and Intake about the owner's own work.
 */
export const READY_LIMIT = 10;

/** Shown when the sprint query found an issue but the model saw no sprint name. */
export const OPEN_SPRINT = 'Open sprint';

/** Finished or parked, by Jira's category or the owner's translations: done, Won't Do or Icebox. */
export function settled(
  status: string,
  category: JiraIssue['statusCategory'],
  translations: StatusTranslations,
): boolean {
  const matched = matchStatus(status, translations);
  return category === 'done' || matched === 'done' || matched === 'wont-do' || matched === 'icebox';
}
