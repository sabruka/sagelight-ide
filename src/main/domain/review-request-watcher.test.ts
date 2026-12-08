import { describe, expect, it } from 'vitest';
import type { Timers } from './intake-service';
import { ReviewRequestWatcher, REVIEW_REQUEST_INTERVAL_MS } from './review-request-watcher';

function manualTimers() {
  const active: Array<{ ms: number; run: () => void }> = [];
  const timers: Timers = {
    every(ms, run) {
      const timer = { ms, run };
      active.push(timer);
      return () => void active.splice(active.indexOf(timer), 1);
    },
  };
  return { timers, active, tick: () => active.forEach((timer) => timer.run()) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function watcher(scan: (urls: readonly string[]) => Promise<void>, urls: () => string[] = () => ['pr-1']) {
  const clock = manualTimers();
  const events: string[] = [];
  const watch = new ReviewRequestWatcher({
    scan: (_signal, prUrls) => scan(prUrls),
    prUrls: urls,
    timers: clock.timers,
    changed: () => events.push('changed'),
    failed: (message) => events.push(`failed: ${message}`),
  });
  return { watch, clock, events };
}

describe('ReviewRequestWatcher', () => {
  it('reads the review channel for the PRs in Intake at start and every 30 minutes, then republishes', async () => {
    const asked: string[][] = [];
    let urls = ['pr-1'];
    const { watch, clock, events } = watcher(
      async (prUrls) => void asked.push([...prUrls]),
      () => urls,
    );

    watch.start();
    await settle();
    expect(clock.active.map((timer) => timer.ms)).toEqual([REVIEW_REQUEST_INTERVAL_MS]);
    expect(REVIEW_REQUEST_INTERVAL_MS).toBe(30 * 60_000);

    urls = ['pr-1', 'pr-2'];
    clock.tick();
    await settle();

    expect(asked).toEqual([['pr-1'], ['pr-1', 'pr-2']]);
    expect(events).toEqual(['changed', 'changed']);
  });

  it('skips a read while Intake holds no PRs', async () => {
    const asked: string[][] = [];
    const { watch, events } = watcher(
      async (prUrls) => void asked.push([...prUrls]),
      () => [],
    );

    watch.start();
    await settle();

    expect(asked).toEqual([]);
    expect(events).toEqual([]);
  });

  it('reports a failed read and tries again on the next tick', async () => {
    let fail = true;
    const { watch, clock, events } = watcher(async () => {
      if (fail) throw new Error('Slack is not connected');
    });

    watch.start();
    await settle();
    fail = false;
    clock.tick();
    await settle();

    expect(events).toEqual(['failed: Slack is not connected', 'changed']);
  });

  it('never starts a second read while one runs, and stops its timer on dispose', async () => {
    let finish = () => {};
    let reads = 0;
    const { watch, clock } = watcher(() => {
      reads += 1;
      return new Promise<void>((resolve) => (finish = resolve));
    });

    watch.start();
    clock.tick();
    expect(reads).toBe(1);
    finish();
    await settle();

    watch.dispose();
    expect(clock.active).toEqual([]);
  });

  it('runs a read on demand, as a full refresh does', async () => {
    const asked: string[][] = [];
    const { watch } = watcher(async (prUrls) => void asked.push([...prUrls]));

    await watch.runNow();

    expect(asked).toEqual([['pr-1']]);
  });
});
