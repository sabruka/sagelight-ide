import type { AssistantAnswer, AssistantApi } from '@shared/ipc';
import { errorMessage } from '../../ui/remote';

export type AssistantPhase =
  | { state: 'idle' }
  | { state: 'running' }
  | { state: 'answered'; result: AssistantAnswer }
  | { state: 'failed'; message: string };

export interface AssistantState {
  prompt: string;
  phase: AssistantPhase;
}

/**
 * The prompt bar's question, run and answer. It lives outside the Intake view, which unmounts when the owner opens
 * Settings, so a running question keeps its Stop button and a paid answer is still there on the way back.
 */
export function createAssistantStore(api: Pick<AssistantApi, 'ask' | 'stop'>) {
  let state: AssistantState = { prompt: '', phase: { state: 'idle' } };
  const listeners = new Set<() => void>();
  const set = (next: Partial<AssistantState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };

  return {
    get: (): AssistantState => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setPrompt: (prompt: string) => set({ prompt }),
    async send(): Promise<void> {
      const question = state.prompt.trim();
      if (question === '' || state.phase.state === 'running') return;
      set({ phase: { state: 'running' } });
      try {
        const result = await api.ask({ prompt: question });
        set({ prompt: '', phase: { state: 'answered', result } });
      } catch (error) {
        set({ phase: { state: 'failed', message: errorMessage(error) } });
      }
    },
    stop: () => void api.stop(),
    dismiss: () => set({ phase: { state: 'idle' } }),
  };
}

export type AssistantStore = ReturnType<typeof createAssistantStore>;
