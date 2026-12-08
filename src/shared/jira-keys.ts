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
