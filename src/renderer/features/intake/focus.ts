// Focus modes: the selected kinds of work go to the top of Intake, then everything else.
// A stable partition of the entries the filters let through, so ranking and bumps still order each group.

import { FOCUS_IDS, type FocusId, type IntakeEntry, type IntakeGroupId } from '@shared/domain';

export interface FocusGroup {
  id: IntakeGroupId;
  entries: readonly IntakeEntry[];
}

interface Rule {
  matches: (entry: IntakeEntry) => boolean;
  /** Orders the group's entries; without it they keep display order. Must be stable. */
  order?: (entries: readonly IntakeEntry[]) => readonly IntakeEntry[];
}

const inSprint = ({ item }: IntakeEntry) =>
  item.kind === 'jira' && typeof item.metadata.sprint === 'string' && item.metadata.sprint !== '';

/** Jira statuses that mean work has not started. Any other status (In Progress, In Review, QA, Blocked) has. */
const NOT_STARTED = new Set(['to do', 'todo', 'backlog', 'open', 'new', 'ready', 'selected for development']);

const started = ({ item }: IntakeEntry) =>
  typeof item.metadata.status === 'string' && !NOT_STARTED.has(item.metadata.status.trim().toLowerCase());

/** Features tiers: sprint work under way, then sprint work not started, then everything else. */
const featureTier = (entry: IntakeEntry): number => (inSprint(entry) ? (started(entry) ? 0 : 1) : 2);

const RULES: Readonly<Record<FocusId, Rule>> = {
  features: {
    matches: ({ item }) => item.kind === 'jira' || item.kind === 'github-issue',
    order: (entries) => entries.toSorted((a, b) => featureTier(a) - featureTier(b)),
  },
  support: {
    matches: ({ item }) =>
      (item.kind === 'github-pr' && item.metadata.role === 'review-requested') ||
      (item.kind === 'slack' && item.metadata.reviewRequest === true),
  },
  'on-call': {
    matches: ({ item }) => item.kind === 'alert' || (item.kind === 'slack' && item.metadata.onCall === true),
  },
};

/** How many of `entries` a focus would pull up, selected or not. */
export const focusCount = (entries: readonly IntakeEntry[], focus: FocusId): number =>
  entries.filter(RULES[focus].matches).length;

/**
 * `entries` (filtered, in display order) as labelled groups: one per selected focus in Features, Support, On-Call
 * order, then the rest. Each entry lands in the first group it matches; empty groups are left out.
 */
export function focusGroups(entries: readonly IntakeEntry[], selected: readonly FocusId[]): FocusGroup[] {
  const groups: FocusGroup[] = [];
  let rest = entries;
  for (const id of FOCUS_IDS.filter((focus) => selected.includes(focus))) {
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

export interface ShownGroup extends FocusGroup {
  /** The header shows; the rows do not. */
  collapsed: boolean;
}

/** `groups` as the list draws them. A group collapses by its header, so without headers none is collapsed. */
export function shownGroups(groups: readonly FocusGroup[], collapsed: readonly IntakeGroupId[]): ShownGroup[] {
  const headers = showsGroupHeaders(groups);
  return groups.map((group) => ({ ...group, collapsed: headers && collapsed.includes(group.id) }));
}

/** The rows the list shows and j/k walk, top to bottom: every row outside a collapsed group. */
export const shownEntries = (groups: readonly ShownGroup[]): IntakeEntry[] =>
  groups.flatMap((group) => (group.collapsed ? [] : group.entries));
