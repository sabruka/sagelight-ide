import type { Exec } from '../github/exec';

/** Bytes a file or folder takes on disk, from `du -sk`; null when du fails. */
export async function diskUsage(exec: Exec, path: string): Promise<number | null> {
  try {
    const { stdout } = await exec('du', ['-sk', path], { timeoutMs: 120_000 });
    const kb = Number.parseInt(stdout, 10);
    return Number.isFinite(kb) ? kb * 1024 : null;
  } catch (error) {
    // du exits 1 when some files can't be read, but still prints the total.
    const partial = error instanceof Error && 'stdout' in error ? Number.parseInt(String(error.stdout), 10) : NaN;
    return Number.isFinite(partial) ? partial * 1024 : null;
  }
}

/** Maps with at most `limit` calls running at once, keeping order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, map: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await map(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
