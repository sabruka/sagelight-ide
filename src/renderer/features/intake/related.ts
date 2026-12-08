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

/** Moves each set's members up to sit right after its first member, in their order; everything else keeps its order. */
export function gatherSets(entries: readonly IntakeEntry[], sets: ReadonlyMap<ItemId, number>): IntakeEntry[] {
  const placed = new Set<number>();
  const result: IntakeEntry[] = [];
  for (const entry of entries) {
    const set = sets.get(entry.item.id);
    if (set === undefined) result.push(entry);
    else if (!placed.has(set)) {
      placed.add(set);
      result.push(...entries.filter((other) => sets.get(other.item.id) === set));
    }
  }
  return result;
}
