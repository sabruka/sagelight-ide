import { describe, expect, it } from 'vitest';
import type { IntakeItem, IntakeSnapshot } from '@shared/domain';
import { makeItem } from '../domain/testing/items';
import { AssistantDesk } from './assistant-desk';

const ticket = makeItem('jira', 'PLAT-77');
const snapshot = { entries: [] } as unknown as IntakeSnapshot;

/** An assistant whose run ends when the test says, or when its signal aborts. */
function slowAssistant() {
  let finish: () => void = () => {};
  return {
    finish: () => finish(),
    ask: (_prompt: string, _intake: unknown, signal: AbortSignal) =>
      new Promise<{ answer: string; items: IntakeItem[]; dropped: number }>((resolve, reject) => {
        finish = () => resolve({ answer: 'Added it.', items: [ticket], dropped: 1 });
        signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
      }),
  };
}

function intake() {
  const added: IntakeItem[][] = [];
  return {
    added,
    snapshot: () => snapshot,
    addItems: (items: readonly IntakeItem[]) => {
      added.push([...items]);
      return items.length;
    },
  };
}

describe('AssistantDesk', () => {
  it('answers, then adds the items, reporting how many were added and dropped', async () => {
    const assistant = slowAssistant();
    const store = intake();
    const desk = new AssistantDesk({ assistant, intake: store, enabled: true });

    const answer = desk.ask('Add PLAT-77');
    assistant.finish();

    await expect(answer).resolves.toEqual({ answer: 'Added it.', added: 1, dropped: 1 });
    expect(store.added).toEqual([[ticket]]);
  });

  it('refuses a second question while one runs', async () => {
    const assistant = slowAssistant();
    const desk = new AssistantDesk({ assistant, intake: intake(), enabled: true });

    const first = desk.ask('One');
    await expect(desk.ask('Two')).rejects.toThrow('Claude is still answering.');
    assistant.finish();
    await first;
  });

  it('stops the run, adding nothing', async () => {
    const assistant = slowAssistant();
    const store = intake();
    const desk = new AssistantDesk({ assistant, intake: store, enabled: true });

    const answer = desk.ask('Add PLAT-77');
    desk.stop();

    await expect(answer).rejects.toThrow('Stopped.');
    expect(store.added).toEqual([]);
    // The desk is free again.
    const next = desk.ask('Again');
    assistant.finish();
    await expect(next).resolves.toMatchObject({ added: 1 });
  });

  it('says Claude is off when it is', async () => {
    const desk = new AssistantDesk({ assistant: slowAssistant(), intake: intake(), enabled: false });

    await expect(desk.ask('Anything')).rejects.toThrow('Claude is off.');
  });
});
