// The Workspace as the renderer sees it: main's snapshot, kept current, and which Space is shown. Module state, so the
// shown Space survives switching tabs and Start can reveal one before the view mounts.

import { useEffect, useState, useSyncExternalStore } from 'react';
import type { WorkspaceSnapshot } from '@shared/domain';
import { sagelight } from '../../api';

let selected: string | null = null;
const listeners = new Set<() => void>();

export function selectSpace(spaceId: string | null): void {
  selected = spaceId;
  for (const listener of listeners) listener();
}

export function useSelectedSpace(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => selected,
  );
}

/** Main's Workspace, asked on mount and updated on every change. Null until the first answer. */
export function useWorkspaceSnapshot(): { snapshot: WorkspaceSnapshot | null; error: unknown } {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    const off = sagelight.workspace.onChanged((next) => live && setSnapshot(next));
    sagelight.workspace.snapshot().then(
      (first) => live && setSnapshot((current) => current ?? first),
      (cause: unknown) => live && setError(cause),
    );
    return () => {
      live = false;
      off();
    };
  }, []);
  return { snapshot, error };
}
