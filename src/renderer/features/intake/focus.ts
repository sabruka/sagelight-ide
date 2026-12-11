// Focus modes: Pinned first, then the selected kinds of work, then everything else.
// A stable partition of the entries the filters let through, so ranking and bumps still order each group.

import {
  FOCUS_IDS,
  type FocusId,
  type IntakeEntry,
  type IntakeGroupId,
  type IsoDate,
  type OpenSessions,
} from '@shared/domain';
import { heldByNobody, heldBySomeoneElse, ownTicketUnderway, ticketFinished, ticketStarted } from '@shared/tickets';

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

const started = ({ item }: IntakeEntry) => ticketStarted(item);

/**
 * Something the owner is actively working on, lit green on its row: a Jira ticket assigned to them (one stored without
 * an assignment counts) that has started and is not finished, a PR they wrote or are asked to review, a Slack message
 * they added or pinned themselves (not one Intake pinned for them), or any item with a Claude session still open. A
 * ticket someone else holds is never green, open session or not.
 */
export const workingOn = (entry: IntakeEntry, sessions: OpenSessions): boolean => {
  const { item } = entry;
  if (item.kind === 'jira' && heldBySomeoneElse(item)) return false;
  if ((sessions[item.id]?.length ?? 0) > 0) return true;
  if (item.kind === 'github-pr') return item.metadata.role === 'author' || item.metadata.role === 'review-requested';
  if (item.kind === 'slack') return entry.pin?.pinned ?? entry.addedAt !== null;
  return ownTicketUnderway(item);
};

/**
 * A ticket the owner worked on that is no longer theirs, lit yellow on its row: someone else holds it (even with a
 * Claude session still open on it), or nobody does, and it is not finished. A row lit green is never yellow.
 */
export const steppedAway = (entry: IntakeEntry, sessions: OpenSessions): boolean => {
  const { item } = entry;
  if (item.kind !== 'jira' || entry.workedOn !== true || ticketFinished(item) || workingOn(entry, sessions)) {
    return false;
  }
  return heldBySomeoneElse(item) || heldByNobody(item);
};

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

/**
 * A Slack message asking the owner directly (a DM or an @mention) that the scout is at least this sure needs them goes
 * to Pinned: the scout's anchors put an unanswered DM or mention at 100 and a thread addressing the owner at 95.
 */
export const PINNED_CERTAINTY = 95;

const addedAt = (entry: IntakeEntry): IsoDate | null => entry.addedAt;
/** When the owner pinned it themselves, else when they added it: what orders the top of Pinned. */
const pinnedAt = (entry: IntakeEntry): IsoDate | null => (entry.pin?.pinned ? entry.pin.at : entry.addedAt);

const certaintyOf = ({ item }: IntakeEntry): number | null =>
  item.kind === 'slack' && typeof item.metadata.certainty === 'number' ? item.metadata.certainty : null;

/** A Slack DM to the owner, or a message that @mentions them; not one asked of a channel. */
const asksOwner = ({ item }: IntakeEntry): boolean => item.metadata.isDm === true || item.metadata.mention === true;

/**
 * What the owner pinned; failing their own pin or unpin, something they added, or a Slack message that asks them
 * directly and surely needs them.
 */
export const isPinned = (entry: IntakeEntry): boolean =>
  entry.pin?.pinned ?? (addedAt(entry) !== null || ((certaintyOf(entry) ?? 0) >= PINNED_CERTAINTY && asksOwner(entry)));

/** Settings → Slack, as Intake applies it. */
export interface SlackView {
  show: boolean;
  threshold: number;
}

/**
 * A Slack message Intake hides: every one while Slack is off, else one the scout scored at or under the owner's
 * threshold. One stored without a score shows while Slack is on; one the owner added always shows.
 */
export const slackHidden = (entry: IntakeEntry, slack: SlackView): boolean => {
  if (entry.item.kind !== 'slack' || addedAt(entry) !== null) return false;
  if (!slack.show) return true;
  const certainty = certaintyOf(entry);
  return certainty !== null && certainty <= slack.threshold;
};

/** What the owner pinned or added first, newest first; then the surest; then the newest. */
const pinnedOrder = (entries: readonly IntakeEntry[]) =>
  entries.toSorted(
    (a, b) =>
      (pinnedAt(b) ?? '').localeCompare(pinnedAt(a) ?? '') ||
      (certaintyOf(b) ?? 0) - (certaintyOf(a) ?? 0) ||
      b.item.updatedAt.localeCompare(a.item.updatedAt),
  );

/** How many of `entries` a focus would pull up, selected or not. */
export const focusCount = (entries: readonly IntakeEntry[], focus: FocusId): number =>
  entries.filter(RULES[focus].matches).length;

/**
 * `entries` (filtered, in display order) as labelled groups: Pinned, always; one per selected focus in Features,
 * Support, On-Call order; then the rest. Each entry lands in the first group it matches; empty groups are left out.
 */
export function focusGroups(entries: readonly IntakeEntry[], selected: readonly FocusId[]): FocusGroup[] {
  const groups: FocusGroup[] = [];
  const pinned = entries.filter(isPinned);
  if (pinned.length > 0) groups.push({ id: 'pinned', entries: pinnedOrder(pinned) });
  let rest = entries.filter((entry) => !isPinned(entry));
  for (const id of FOCUS_IDS.filter((focus) => selected.includes(focus))) {
    const { matches, order } = RULES[id];
    const matched = rest.filter(matches);
    rest = rest.filter((entry) => !matches(entry));
    if (matched.length > 0) groups.push({ id, entries: order ? order(matched) : matched });
  }
  if (rest.length > 0) groups.push({ id: 'rest', entries: rest });
  return groups;
}

/**
 * The "finish what you started" rule: in each group, every row the owner is working on (the green dot, `workingOn`)
 * comes before every row they are not. Each side keeps the group's order, so ranking, bumps and a focus's own order
 * still decide within it.
 */
export function finishWhatYouStarted<G extends FocusGroup>(
  groups: readonly G[],
  working: (entry: IntakeEntry) => boolean,
): G[] {
  return groups.map((group) => ({
    ...group,
    entries: [...group.entries.filter(working), ...group.entries.filter((entry) => !working(entry))],
  }));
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
