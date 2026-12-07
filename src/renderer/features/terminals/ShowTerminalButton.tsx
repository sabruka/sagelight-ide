import { useEffect, useState } from 'react';
import type { TerminalWindowState } from '@shared/domain';
import { sagelight } from '../../api';
import { Button } from '../../ui/Button';

/** The terminal window's state, kept current by main. Null until the first answer. */
function useTerminalWindow(): TerminalWindowState | null {
  const [state, setState] = useState<TerminalWindowState | null>(null);
  useEffect(() => {
    let heard = false;
    const unsubscribe = sagelight.terminals.onWindowState((next) => {
      heard = true;
      setState(next);
    });
    sagelight.terminals.windowState().then(
      (first) => heard || setState(first),
      () => {},
    );
    return unsubscribe;
  }, []);
  return state;
}

/** "Terminal · N" in the top bar while sessions run in the hidden terminal window. Shows the window again. */
export function ShowTerminalButton() {
  const state = useTerminalWindow();
  if (!state || state.visible || state.sessions === 0) return null;
  return (
    <Button
      variant="ghost"
      icon="terminal"
      title="Show the terminal window"
      onClick={() => void sagelight.terminals.showWindow()}
    >
      Terminal · {state.sessions}
    </Button>
  );
}
