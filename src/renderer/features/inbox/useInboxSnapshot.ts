import { useEffect, useState } from 'react';
import type { InboxSnapshot } from '@shared/domain';
import { sagelight } from '../../api';
import { errorMessage, type Remote } from '../../ui/remote';

/**
 * The one copy of the inbox snapshot: the initial fetch plus every pushed update.
 * Subscribes before fetching, and a pushed snapshot always wins over a slower initial fetch.
 */
export function useInboxSnapshot() {
  const [state, setState] = useState<Remote<InboxSnapshot>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    let pushed = false;
    const unsubscribe = sagelight.inbox.onSnapshot((snapshot) => {
      pushed = true;
      if (live) setState({ status: 'ready', value: snapshot });
    });
    sagelight.inbox.getSnapshot().then(
      (snapshot) => live && !pushed && setState({ status: 'ready', value: snapshot }),
      (error: unknown) => live && !pushed && setState({ status: 'error', message: errorMessage(error) }),
    );
    return () => {
      live = false;
      unsubscribe();
    };
  }, [attempt]);

  const retry = () => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  };
  return { state, retry };
}
