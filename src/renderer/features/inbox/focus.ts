// Focus modes: the selected kinds of work go to the top of the inbox, then the owner's own open PRs, then the rest.
// A stable partition of the entries the filters let through, so ranking and bumps still order each group.

import { FOCUS_IDS, type FocusId, type InboxEntry } from '@shared/domain';

/** The selected focuses, then the owner's open PRs (always), then everything else. */
export type GroupId = FocusId | 'own-prs' | 'rest';

export interface FocusGroup {
  id: GroupId;
  entries: readonly InboxEntry[];
}

interface Rule {
  matches: (entry: InboxEntry) => boolean;
  /** Orders the group's entries; without it they keep display order. Must be stable. */
  order?: (entries: readonly InboxEntry[]) => readonly InboxEntry[];
}

const isOwnOpenPr = ({ item }: InboxEntry) =>
  item.kind === 'github-pr' && item.metadata.role === 'author' && item.metadata.draft !== true;

const inSprint = ({ item }: InboxEntry) =>
  item.kind === 'jira' && typeof item.metadata.sprint === 'string' && item.metadata.sprint !== '';

/** An entry without a creation time (a snapshot saved before PRs carried one) sorts after those with one. */
const openedAt = ({ item }: InboxEntry) =>
  typeof item.metadata.createdAt === 'string' ? item.metadata.createdAt : '￿';

const RULES: Readonly<Record<Exclude<GroupId, 'rest'>, Rule>> = {
  features: {
    matches: ({ item }) => item.kind === 'jira' || item.kind === 'github-issue',
    order: (entries) => [...entries.filter(inSprint), ...entries.filter((entry) => !inSprint(entry))],
  },
  support: {
    matches: ({ item }) => item.kind === 'github-pr' && item.metadata.role === 'review-requested',
  },
  'on-call': {
    matches: ({ item }) => item.kind === 'alert' || (item.kind === 'slack' && item.metadata.onCall === true),
  },
  'own-prs': {
    matches: isOwnOpenPr,
    order: (entries) => entries.toSorted((a, b) => openedAt(a).localeCompare(openedAt(b))),
  },
};

/** How many of `entries` a focus would pull up, selected or not. */
export const focusCount = (entries: readonly InboxEntry[], focus: FocusId): number =>
  entries.filter(RULES[focus].matches).length;

/**
 * `entries` (filtered, in display order) as labelled groups: one per selected focus in Features, Support, On-Call
 * order, then the owner's open PRs oldest first, then the rest. Each entry lands in the first group it matches;
 * empty groups are left out.
 */
export function focusGroups(entries: readonly InboxEntry[], selected: readonly FocusId[]): FocusGroup[] {
  const ids = [...FOCUS_IDS.filter((id) => selected.includes(id)), 'own-prs' as const];
  const groups: FocusGroup[] = [];
  let rest = entries;
  for (const id of ids) {
    const { matches, order } = RULES[id];
    const matched = rest.filter(matches);
    rest = rest.filter((entry) => !matches(entry));
    if (matched.length > 0) groups.push({ id, entries: order ? order(matched) : matched });
  }
  if (rest.length > 0) groups.push({ id: 'rest', entries: rest });
  return groups;
}

/** Headers only help when something was pulled up; a lone "everything else" group needs none. */
export const showsGroupHeaders = (groups: readonly FocusGroup[]): boolean => groups.some((g) => g.id !== 'rest');
