import { useEffect, useSyncExternalStore } from 'react';
import { sagelight } from '../../api';

/** What the window shows: nothing until settings load, first-run setup, or the app. */
export type SetupGate = 'loading' | 'setup' | 'app';

let current: SetupGate = 'loading';
const listeners = new Set<() => void>();

function show(gate: SetupGate): void {
  if (gate === current) return;
  current = gate;
  for (const listener of listeners) listener();
}

/** Settings owns `setupDone`; this mirrors it for the window, and changes both together. */
export const setupGate = {
  get: (): SetupGate => current,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Setup finished or skipped: saves it, then shows the app. */
  async finish(): Promise<void> {
    await sagelight.settings.update({ setupDone: true });
    show('app');
  },
  /** Settings → Run setup again. */
  async reopen(): Promise<void> {
    await sagelight.settings.update({ setupDone: false });
    show('setup');
  },
};

/** Which screen the window shows. Mount once, at the root. */
export function useSetupGate(): SetupGate {
  useEffect(() => {
    if (current !== 'loading') return;
    // Settings that fail to load show the app, whose Settings view reports the failure.
    sagelight.settings.get().then(
      (settings) => show(settings.setupDone ? 'app' : 'setup'),
      () => show('app'),
    );
  }, []);
  return useSyncExternalStore(setupGate.subscribe, setupGate.get);
}
