import { JIRA_KEY } from './metadata';

/** What the owner pasted into "Add a Ticket/PR": a GitHub PR, or a Jira ticket by key. */
export type ItemReference =
  { kind: 'github'; owner: string; name: string; number: number } | { kind: 'jira'; key: string };

export const REFERENCE_HINT = 'Paste a GitHub PR link or a Jira ticket key, such as PLAT-123.';

const PR_URL = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#]\S*)?$/i;
const JIRA_URL = /^https?:\/\/[^/\s]+\S*?(?:\/browse\/|[?&]selectedIssue=)([a-z][a-z0-9_]*-\d+)(?:[/?#&]\S*)?$/i;

/** A PR link, a Jira key (any case) or a Jira ticket link; null for anything else. */
export function parseItemReference(text: string): ItemReference | null {
  const trimmed = text.trim();
  const pr = PR_URL.exec(trimmed);
  if (pr) return { kind: 'github', owner: pr[1]!, name: pr[2]!, number: Number(pr[3]) };
  const key = (JIRA_URL.exec(trimmed)?.[1] ?? trimmed).toUpperCase();
  return JIRA_KEY.test(key) ? { kind: 'jira', key } : null;
}
