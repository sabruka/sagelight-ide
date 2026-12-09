import type { Priorities } from '@shared/domain';

export const ALGORITHM_LABEL = 'Basic Prioritization Algorithm';

/** One row of the priority list: an owner's entry, or the Basic Prioritization Algorithm's place among them. */
export type PriorityRow = { kind: 'entry'; text: string } | { kind: 'algorithm' };

export function priorityRows({ before, after }: Priorities): PriorityRow[] {
  const entry = (text: string): PriorityRow => ({ kind: 'entry', text });
  return [...before.map(entry), { kind: 'algorithm' }, ...after.map(entry)];
}

/** The rows back into entries before and after the algorithm. */
export function fromRows(rows: readonly PriorityRow[]): Priorities {
  const at = rows.findIndex((row) => row.kind === 'algorithm');
  const texts = (part: readonly PriorityRow[]) => part.flatMap((row) => (row.kind === 'entry' ? [row.text] : []));
  return { before: texts(rows.slice(0, at)), after: texts(rows.slice(at + 1)) };
}

/** The list with row `index` swapped with its neighbour `by` (-1 up, 1 down); unchanged at either end. */
export function moved(priorities: Priorities, index: number, by: -1 | 1): Priorities {
  const rows = priorityRows(priorities);
  const target = index + by;
  if (index < 0 || index >= rows.length || target < 0 || target >= rows.length) return priorities;
  [rows[index], rows[target]] = [rows[target]!, rows[index]!];
  return fromRows(rows);
}

/** A new entry goes last before the algorithm, so it counts at once. */
export const added = ({ before, after }: Priorities, text: string): Priorities => ({
  before: [...before, text],
  after,
});

export const removed = (priorities: Priorities, index: number): Priorities =>
  fromRows(priorityRows(priorities).filter((row, i) => i !== index || row.kind === 'algorithm'));

export const edited = (priorities: Priorities, index: number, text: string): Priorities =>
  fromRows(
    priorityRows(priorities).map((row, i) => (i === index && row.kind === 'entry' ? { kind: 'entry', text } : row)),
  );
