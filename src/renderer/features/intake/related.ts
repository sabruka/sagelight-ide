// Related sets: a Jira ticket and the PRs that name its key, shown together under one coloured outline. A display
// rule only: ranking and storage do not change.

import type { IntakeEntry, ItemId } from '@shared/domain';
import { jiraKeysOf } from '@shared/jira-keys';

/**
 * Each entry's set number, for entries sharing a Jira key with another (through any chain: a PR naming two keys joins
 * both). Sets are numbered 0, 1, 2… by their first entry's position; entries in no set are absent.
 */
export function relatedSets(entries: readonly IntakeEntry[], projects: ReadonlySet<string>): Map<ItemId, number> {
  // Union-find over entry indexes, joined through the first entry seen with each key.
  const parent = entries.map((_, index) => index);
  const find = (index: number): number => {
    while (parent[index] !== index) index = parent[index] = parent[parent[index]!]!;
    return index;
  };
  const firstWithKey = new Map<string, number>();
  entries.forEach((entry, index) => {
    for (const key of jiraKeysOf(entry.item, projects)) {
      const first = firstWithKey.get(key);
      if (first === undefined) firstWithKey.set(key, index);
      else {
        const [low, high] = [find(first), find(index)].sort((x, y) => x - y);
        parent[high!] = low!;
      }
    }
  });

  const size = new Map<number, number>();
  entries.forEach((_, index) => size.set(find(index), (size.get(find(index)) ?? 0) + 1));
  const numbers = new Map<number, number>();
  const sets = new Map<ItemId, number>();
  entries.forEach((entry, index) => {
    const root = find(index);
    if ((size.get(root) ?? 0) < 2) return;
    if (!numbers.has(root)) numbers.set(root, numbers.size);
    sets.set(entry.item.id, numbers.get(root)!);
  });
  return sets;
}

/**
 * `groups` with each set gathered at its first member, inside that member's group: members in later groups move up to
 * sit after it. Rows of groups that `staysPut` (Pinned) neither move nor anchor a set. Groups the move empties go.
 */
export function gatherGroups<G extends { id: string; entries: readonly IntakeEntry[] }>(
  groups: readonly G[],
  sets: ReadonlyMap<ItemId, number>,
  staysPut: (group: G) => boolean = () => false,
): G[] {
  const movable = groups.filter((group) => !staysPut(group)).flatMap((group) => group.entries);
  const members = new Map<number, IntakeEntry[]>();
  for (const entry of movable) {
    const set = sets.get(entry.item.id);
    if (set !== undefined) members.set(set, [...(members.get(set) ?? []), entry]);
  }
  const placed = new Set<number>();
  return groups
    .map((group) => {
      if (staysPut(group)) return group;
      const entries: IntakeEntry[] = [];
      for (const entry of group.entries) {
        const set = sets.get(entry.item.id);
        if (set === undefined) entries.push(entry);
        else if (!placed.has(set)) {
          placed.add(set);
          entries.push(...members.get(set)!);
        }
      }
      return { ...group, entries };
    })
    .filter((group) => group.entries.length > 0);
}

/** Where a row sits in its run of set members, so one outline wraps the run: null for a row in no set. */
export type SetEdge = 'only' | 'first' | 'middle' | 'last';

/** The edge of `entries[index]` in the run of neighbouring rows from the same set. */
export function setEdge(
  entries: readonly IntakeEntry[],
  index: number,
  sets: ReadonlyMap<ItemId, number>,
): SetEdge | null {
  const setOf = (at: number) => {
    const entry = entries[at];
    return entry === undefined ? undefined : sets.get(entry.item.id);
  };
  const set = setOf(index);
  if (set === undefined) return null;
  const joinsAbove = setOf(index - 1) === set;
  const joinsBelow = setOf(index + 1) === set;
  if (joinsAbove && joinsBelow) return 'middle';
  if (joinsAbove) return 'last';
  if (joinsBelow) return 'first';
  return 'only';
}
