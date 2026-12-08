import { describe, expect, it } from 'vitest';
import type { AssistantAnswer } from '@shared/ipc';
import { createAssistantStore } from './assistant-store';

/** An assistant API whose answer the test releases. */
function slowApi() {
  let settle: { resolve: (answer: AssistantAnswer) => void; reject: (error: Error) => void } | null = null;
  return {
    stops: 0,
    answer: (answer: AssistantAnswer) => settle?.resolve(answer),
    fail: (error: Error) => settle?.reject(error),
    ask: () =>
      new Promise<AssistantAnswer>((resolve, reject) => {
        settle = { resolve, reject };
      }),
    async stop() {
      this.stops += 1;
    },
  };
}

describe('the prompt bar store', () => {
  it('keeps a running question and its answer for whoever reads it next, as after leaving Intake and coming back', async () => {
    const api = slowApi();
    const store = createAssistantStore(api);
    store.setPrompt('what is top?');

    const sent = store.send();
    // Intake unmounted and mounted again: a fresh reader sees the run.
    expect(store.get()).toMatchObject({ prompt: 'what is top?', phase: { state: 'running' } });

    api.answer({ answer: 'PLAT-482.', added: 0, dropped: 0 });
    await sent;
    expect(store.get()).toEqual({
      prompt: '',
      phase: { state: 'answered', result: { answer: 'PLAT-482.', added: 0, dropped: 0 } },
    });
  });

  it('keeps the question when Claude fails, and tells subscribers', async () => {
    const api = slowApi();
    const store = createAssistantStore(api);
    let calls = 0;
    store.subscribe(() => (calls += 1));
    store.setPrompt('what is top?');

    const sent = store.send();
    api.fail(new Error('Claude is off.'));
    await sent;

    expect(store.get()).toEqual({ prompt: 'what is top?', phase: { state: 'failed', message: 'Claude is off.' } });
    expect(calls).toBeGreaterThan(0);
  });

  it('sends nothing empty or while a question runs', async () => {
    const api = slowApi();
    const store = createAssistantStore(api);

    await store.send();
    expect(store.get().phase).toEqual({ state: 'idle' });

    store.setPrompt('one');
    void store.send();
    store.setPrompt('two');
    await store.send();
    expect(store.get()).toMatchObject({ prompt: 'two', phase: { state: 'running' } });
  });
});
