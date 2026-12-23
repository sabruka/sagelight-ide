// Jira keys named by Intake items: a ticket's own key, and the keys a PR's title or branch names. Related sets and
// Merge PR link tickets and PRs through these; multi-repo Start finds a ticket's repos through them.

import type { IntakeItem } from './domain';

/** A key candidate: a project prefix, a dash and a number, not inside a longer word or number. */
const KEY = /(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9_]*)-(\d+)(?![0-9])/g;

const projectOf = (key: string): string => key.slice(0, key.lastIndexOf('-')).toUpperCase();

/** The uppercase project prefixes of the Jira tickets present. */
export function projectsOf(items: readonly IntakeItem[]): Set<string> {
  return new Set(items.filter((item) => item.kind === 'jira').map((item) => projectOf(item.externalId)));
}

/**
 * A ticket's own key; the keys a PR's title and branch name, uppercased, distinct, in order. A PR's key counts only
 * when its project is in `projects`, so a branch such as `fix-123-login` names nothing.
 */
export function jiraKeysOf(item: IntakeItem, projects: ReadonlySet<string>): string[] {
  if (item.kind === 'jira') return [item.externalId.toUpperCase()];
  if (item.kind !== 'github-pr') return [];
  const branch = typeof item.metadata.branch === 'string' ? item.metadata.branch : '';
  const keys = [...`${item.title} ${branch}`.matchAll(KEY)]
    .filter(([, project]) => projects.has(project!.toUpperCase()))
    .map(([key]) => key.toUpperCase());
  return [...new Set(keys)];
}

/**
 * The ticket a PR nests under: the one Jira ticket among `items` its title or branch names. Null when it names none of
 * them, or more than one. A PR's Claude actions go into a session open on it.
 */
export function parentTicketOf(pr: IntakeItem, items: readonly IntakeItem[]): IntakeItem | null {
  if (pr.kind !== 'github-pr') return null;
  const keys = jiraKeysOf(pr, projectsOf(items));
  const named = items.filter((item) => item.kind === 'jira' && keys.includes(item.externalId.toUpperCase()));
  return named.length === 1 ? named[0]! : null;
}

/** A key written in capitals, `PLAT-482`, not inside a longer word or number. */
const UPPERCASE_KEY = /(?<![A-Za-z0-9])[A-Z][A-Z0-9_]*-\d+(?![0-9])/;

/**
 * The ticket a PR is for: the first key its title or branch names from a project in `projects`, else the first one
 * written in capitals there, else null.
 */
export function ticketOfPullRequest(pr: IntakeItem, projects: ReadonlySet<string>): string | null {
  const [known] = jiraKeysOf(pr, projects);
  if (known !== undefined) return known;
  const branch = typeof pr.metadata.branch === 'string' ? pr.metadata.branch : '';
  return UPPERCASE_KEY.exec(pr.title)?.[0] ?? UPPERCASE_KEY.exec(branch)?.[0] ?? null;
}

/** The name of the Claude session reviewing a PR: `Review Request: PLAT-482`, else the PR, `Review Request: web#4`. */
export const reviewSessionTitle = (pr: IntakeItem, projects: ReadonlySet<string>): string =>
  `Review Request: ${ticketOfPullRequest(pr, projects) ?? pr.externalId}`;
