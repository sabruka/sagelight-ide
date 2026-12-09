import { appendFileSync } from 'node:fs';
import type { MoveTarget } from '@shared/statuses';
import type { TicketActions } from '../../domain/ports';
import type { Ticket } from '../../domain/tickets';

/** Stands in for Jira in end-to-end runs (SAGELIGHT_FAKE_JIRA_WRITES): records each write as a JSON line. */
export class RecordingTicketActions implements TicketActions {
  constructor(private readonly path: string) {}

  async closeWontDo({ key, site }: Ticket, comment: string, _signal?: AbortSignal): Promise<void> {
    appendFileSync(this.path, `${JSON.stringify({ type: 'closeWontDo', key, site, comment })}\n`);
  }

  async moveTicket({ key, site }: Ticket, to: MoveTarget, _signal?: AbortSignal): Promise<void> {
    appendFileSync(this.path, `${JSON.stringify({ type: 'moveTicket', key, site, to })}\n`);
  }
}
