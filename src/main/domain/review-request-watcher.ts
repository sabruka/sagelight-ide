// Keeps Review requested current: reads the review channel for the PRs in Intake at launch, every 30 minutes and with
// each full refresh, then has the snapshot go out again so the rows show what it found.

import type { Timers } from './intake-service';

export const REVIEW_REQUEST_INTERVAL_MS = 30 * 60_000;
/** One read: a search per PR and a thread or two. */
const READ_TIMEOUT_MS = 180_000;

export interface ReviewRequestWatcherDeps {
  scan: (signal: AbortSignal, prUrls: readonly string[]) => Promise<void>;
  /** The GitHub links of the PRs in Intake now. */
  prUrls: () => readonly string[];
  timers: Timers;
  /** A read finished: the snapshot goes out again with what it recorded. */
  changed: () => void;
  failed: (message: string) => void;
}

export class ReviewRequestWatcher {
  private reading: Promise<void> | null = null;
  private readonly lifetime = new AbortController();
  private stopTimer: (() => void) | null = null;

  constructor(private readonly deps: ReviewRequestWatcherDeps) {}

  start(): void {
    void this.runNow();
    this.stopTimer = this.deps.timers.every(REVIEW_REQUEST_INTERVAL_MS, () => void this.runNow());
  }

  /** Reads now, or joins the read already running. */
  runNow(): Promise<void> {
    this.reading ??= this.read().finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  dispose(): void {
    this.stopTimer?.();
    this.stopTimer = null;
    this.lifetime.abort(new Error('Sagelight is quitting.'));
  }

  private async read(): Promise<void> {
    const urls = this.deps.prUrls();
    if (urls.length === 0) return;
    try {
      await this.deps.scan(AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(READ_TIMEOUT_MS)]), urls);
      if (!this.lifetime.signal.aborted) this.deps.changed();
    } catch (error) {
      if (!this.lifetime.signal.aborted) this.deps.failed(error instanceof Error ? error.message : String(error));
    }
  }
}
