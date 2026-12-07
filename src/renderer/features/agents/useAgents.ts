import { useEffect, useState } from 'react';
import type { AgentFile } from '@shared/domain';
import { sagelight } from '../../api';

/** The agents folder, kept current by the main process's `changed` broadcast. Null until the first load. */
export function useAgents(): { agents: readonly AgentFile[] | null; loadError: string | null } {
  const [agents, setAgents] = useState<readonly AgentFile[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const unsubscribe = sagelight.agents.onChanged(setAgents);
    sagelight.agents.list().then(
      (loaded) => live && setAgents(loaded),
      (error: unknown) => live && setLoadError(errorText(error)),
    );
    return () => {
      live = false;
      unsubscribe();
    };
  }, []);

  return { agents, loadError };
}

/** The message of an error thrown in main, without Electron's "Error invoking remote method" wrapper. */
export function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '');
}
