import type { ClearResult } from '@shared/domain';

export interface Noun {
  one: string;
  many: string;
}

const count = (n: number, noun: Noun) => `${n} ${n === 1 ? noun.one : noun.many}`;
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** "2.0 MB": binary units, one decimal past bytes. */
export function formatBytes(bytes: number): string {
  const units = ['KB', 'MB', 'GB', 'TB'];
  if (bytes < 1024) return `${bytes} B`;
  let value = bytes;
  let unit = -1;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

/** The line a clear leaves: what it removed and freed, then what it kept and why. */
export function clearSummary(result: ClearResult, noun: Noun, olderThan: number): string {
  if (result.removed.length === 0 && result.skipped.length === 0) return `Nothing was older than ${days(olderThan)}.`;
  const parts: string[] = [];
  if (result.removed.length > 0) {
    const freed = result.freedBytes > 0 ? `, freeing ${formatBytes(result.freedBytes)}` : '';
    parts.push(`Removed ${count(result.removed.length, noun)}${freed}.`);
  }
  if (result.skipped.length > 0) {
    const why = result.skipped.map(({ path, reason }) => `${path} (${reason})`).join('; ');
    parts.push(`Kept ${result.skipped.length}: ${why}.`);
  }
  return parts.join(' ');
}

export const confirmClear = (n: number, noun: Noun, olderThan: number): string =>
  `Remove ${count(n, noun)} unused for ${days(olderThan)} or more?`;
