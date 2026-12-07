import { useEffect, useState } from 'react';

/** Data that comes from the main process. One union instead of loading/error booleans. */
export type Remote<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; value: T };

const IPC_PREFIX = /^Error invoking remote method '[^']+': (?:\w*Error: )?/;

/** The owner-facing text of a rejected API call, without Electron's IPC wrapper. */
export function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(IPC_PREFIX, '');
}

/**
 * Loads `load()` on mount. `reload` refetches while the current value stays on screen; `retry` shows loading first.
 * `load` must be stable (declare it at module level), because it is an effect dependency.
 */
export function useRemote<T>(load: () => Promise<T>) {
  const [state, setState] = useState<Remote<T>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    load().then(
      (value) => live && setState({ status: 'ready', value }),
      (error: unknown) => live && setState({ status: 'error', message: errorMessage(error) }),
    );
    return () => {
      live = false;
    };
  }, [load, attempt]);

  return {
    state,
    reload: () => setAttempt((n) => n + 1),
    retry: () => {
      setState({ status: 'loading' });
      setAttempt((n) => n + 1);
    },
    replace: (value: T) => setState({ status: 'ready', value }),
  };
}
