import type { AssistantAnswer } from '@shared/ipc';
import type { IntakeEntry, IntakeItem, IntakeSnapshot } from '@shared/domain';

const ASK_TIMEOUT_MS = 3 * 60_000;

export interface AssistantDeskDeps {
  assistant: {
    ask(
      prompt: string,
      intake: readonly IntakeEntry[],
      signal: AbortSignal,
    ): Promise<{ answer: string; items: IntakeItem[]; dropped: number }>;
  };
  intake: { snapshot(): IntakeSnapshot; addItems(items: readonly IntakeItem[]): number };
  /** False when Claude is off (SAGELIGHT_CLAUDE=off). */
  enabled: boolean;
  timeoutMs?: number;
}

/** Runs the prompt bar's questions one at a time; adds what Claude found only once its answer is in. */
export class AssistantDesk {
  private running: AbortController | null = null;

  constructor(private readonly deps: AssistantDeskDeps) {}

  async ask(prompt: string): Promise<AssistantAnswer> {
    if (!this.deps.enabled) throw new Error('Claude is off.');
    if (this.running) throw new Error('Claude is still answering.');
    const controller = new AbortController();
    this.running = controller;
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(this.deps.timeoutMs ?? ASK_TIMEOUT_MS)]);
      const { answer, items, dropped } = await this.deps.assistant.ask(
        prompt,
        this.deps.intake.snapshot().entries,
        signal,
      );
      signal.throwIfAborted();
      const added = items.length === 0 ? 0 : this.deps.intake.addItems(items);
      return { answer, added, dropped };
    } finally {
      this.running = null;
    }
  }

  stop(): void {
    this.running?.abort(new Error('Stopped.'));
  }
}
