import { closeSync, mkdirSync, openSync, readSync, statSync, watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';

/**
 * Follows the hook events Claude terminals append to `<dir>/<terminal id>.jsonl`, handing each complete line's JSON to
 * `onEvent` once. A line still being written waits for its newline.
 */
export class HookEventTail {
  private readonly read = new Map<string, { offset: number; partial: string }>();
  private watcher: FSWatcher | null = null;

  constructor(
    private readonly dir: string,
    private readonly onEvent: (terminalId: string, payload: Record<string, unknown>) => void,
  ) {}

  start(): void {
    mkdirSync(this.dir, { recursive: true });
    this.watcher = watch(this.dir, (_event, name) => {
      if (name) this.drain(name.toString());
    });
  }

  /** Reads what `name` gained since last time. */
  drain(name: string): void {
    if (!name.endsWith('.jsonl')) return;
    const path = join(this.dir, name);
    const state = this.read.get(name) ?? { offset: 0, partial: '' };
    let size: number;
    try {
      size = statSync(path).size;
    } catch {
      return;
    }
    if (size <= state.offset) return;
    const buffer = Buffer.alloc(size - state.offset);
    const fd = openSync(path, 'r');
    try {
      readSync(fd, buffer, 0, buffer.length, state.offset);
    } finally {
      closeSync(fd);
    }
    const lines = (state.partial + buffer.toString('utf8')).split('\n');
    state.partial = lines.pop() ?? '';
    state.offset = size;
    this.read.set(name, state);
    const terminalId = name.slice(0, -'.jsonl'.length);
    for (const line of lines) {
      if (line.trim() === '') continue;
      try {
        const payload: unknown = JSON.parse(line);
        if (typeof payload === 'object' && payload !== null)
          this.onEvent(terminalId, payload as Record<string, unknown>);
      } catch {
        // A line that isn't JSON changes nothing.
      }
    }
  }

  dispose(): void {
    this.watcher?.close();
  }
}
