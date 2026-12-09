// Tabs and Spaces still open on work that is finished: a ticket Done or closed, an item the owner parked, or one no
// source returns any more. Listed in Workspace Maintenance, to close one at a time or all at once.

import type { CloseWindowsResult, FinishedWindow, IntakeEntry, TerminalApp } from '@shared/domain';
import { ticketFinished } from '@shared/tickets';
import type { OpenWindow } from '../launch/launch-service';

export interface FinishedWindowsDeps {
  windows: () => Promise<OpenWindow[]>;
  /** Every Intake entry, hidden ones included. */
  entries: () => readonly IntakeEntry[];
  close: (app: TerminalApp, handle: string) => Promise<void>;
}

/** Why the window's work is finished, or null while it is not. */
export function finishedReason(entry: IntakeEntry | undefined): string | null {
  if (!entry) return 'No longer in Intake';
  if (entry.item.kind === 'jira' && ticketFinished(entry.item)) return String(entry.item.metadata.status);
  if (entry.visibility.state === 'parked') return 'Parked';
  return null;
}

const idOf = ({ app, handle }: Pick<OpenWindow, 'app' | 'handle'>): string => `${app} ${handle}`;

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class FinishedWindows {
  constructor(private readonly deps: FinishedWindowsDeps) {}

  async list(): Promise<FinishedWindow[]> {
    return (await this.found()).map(({ window, entry, reason }) => ({
      id: idOf(window),
      app: window.app,
      title: window.title,
      itemTitle: entry?.item.title ?? null,
      reason,
    }));
  }

  /** Closes the named windows that are still open on finished work; an id from an old list closes nothing. */
  async close(ids: readonly string[]): Promise<CloseWindowsResult> {
    const wanted = new Set(ids);
    const result: CloseWindowsResult = { closed: [], failed: [] };
    for (const { window } of await this.found()) {
      if (!wanted.has(idOf(window))) continue;
      try {
        await this.deps.close(window.app, window.handle);
        result.closed.push(window.title);
      } catch (error) {
        result.failed.push({ title: window.title, reason: message(error) });
      }
    }
    return result;
  }

  private async found() {
    const entries = new Map(this.deps.entries().map((entry) => [entry.item.id, entry]));
    return (await this.deps.windows()).flatMap((window) => {
      const entry = entries.get(window.itemId);
      const reason = finishedReason(entry);
      return reason === null ? [] : [{ window, entry, reason }];
    });
  }
}
