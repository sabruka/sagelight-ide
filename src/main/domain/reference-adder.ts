import type { IntakeItem } from '@shared/domain';
import type { AddedReference } from '@shared/ipc';
import { parseItemReference, REFERENCE_HINT } from './item-reference';

const ADD_TIMEOUT_MS = 60_000;

export interface ReferenceAdderDeps {
  /** The PR read through `gh`; rejects with why it cannot be added (merged, closed, not found). */
  pullRequest(ref: { owner: string; name: string; number: number }, signal: AbortSignal): Promise<IntakeItem>;
  /** The ticket read through the Jira API; rejects when the API is not set up or Jira has no such ticket. */
  ticket(key: string, signal: AbortSignal): Promise<IntakeItem>;
  intake: { addItems(items: readonly IntakeItem[]): number };
  /** Pins the row, so it shows at the top of Pinned. */
  pin(item: IntakeItem): void;
  timeoutMs?: number;
}

/** "Add a Ticket/PR": reads one PR or ticket straight from its API (no Claude run), adds it to Intake and pins it. */
export class ReferenceAdder {
  constructor(private readonly deps: ReferenceAdderDeps) {}

  async add(text: string): Promise<AddedReference> {
    const ref = parseItemReference(text);
    if (ref === null) throw new Error(REFERENCE_HINT);
    const signal = AbortSignal.timeout(this.deps.timeoutMs ?? ADD_TIMEOUT_MS);
    const item =
      ref.kind === 'github' ? await this.deps.pullRequest(ref, signal) : await this.deps.ticket(ref.key, signal);
    const fresh = this.deps.intake.addItems([item]);
    this.deps.pin(item);
    return { itemId: item.id, title: item.title, already: fresh === 0 };
  }
}
