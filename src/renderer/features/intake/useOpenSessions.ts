import { useCallback, useEffect, useState } from 'react';
import type { OpenSessions } from '@shared/domain';
import { sagelight } from '../../api';

/** How often Intake asks the worker app which Claude sessions are still open. */
const POLL_MS = 10_000;

/**
 * The Claude sessions open in the worker app, for Resume: asked on mount, every 10 seconds, and whenever Sagelight's
 * window comes back to the front, since the owner may have closed one meanwhile. A failed ask keeps the last answer.
 */
export function useOpenSessions(): { sessions: OpenSessions; recheck: () => void } {
  const [sessions, setSessions] = useState<OpenSessions>({});

  const recheck = useCallback(() => {
    sagelight.launches.sessions().then(setSessions, () => {});
  }, []);

  useEffect(() => {
    recheck();
    const timer = setInterval(recheck, POLL_MS);
    window.addEventListener('focus', recheck);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', recheck);
    };
  }, [recheck]);

  return { sessions, recheck };
}
