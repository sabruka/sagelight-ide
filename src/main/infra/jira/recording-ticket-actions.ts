import { appendFileSync } from 'node:fs';
import type { SprintPerson } from '@shared/domain';
import type { FlowStep, MoveTarget } from '@shared/statuses';
import type { TicketActions } from '../../domain/ports';
import type { Ticket } from '../../domain/tickets';

/** The sprint board end-to-end runs see. */
export const FAKE_SPRINT_PEOPLE: readonly SprintPerson[] = [
  { accountId: 'acct-ana', displayName: 'Ana Ortiz' },
  { accountId: 'acct-sam', displayName: 'Sam Quinn' },
];

/**
 * Stands in for Jira in end-to-end runs (SAGELIGHT_FAKE_JIRA_WRITES): records each write as a JSON line, and reads
 * FAKE_SPRINT_PEOPLE as every sprint board.
 */
export class RecordingTicketActions implements TicketActions {
  constructor(private readonly path: string) {}

  async closeWontDo({ key, site }: Ticket, comment: string, _signal?: AbortSignal): Promise<void> {
    appendFileSync(this.path, `${JSON.stringify({ type: 'closeWontDo', key, site, comment })}\n`);
  }

  async moveTicket(
    { key, site }: Ticket,
    to: MoveTarget,
    _signal?: AbortSignal,
    assignee?: SprintPerson | null,
  ): Promise<void> {
    const write = {
      type: 'moveTicket',
      key,
      site,
      to,
      ...(assignee !== undefined ? { assignee: assignee?.accountId ?? null } : {}),
    };
    appendFileSync(this.path, `${JSON.stringify(write)}\n`);
  }

  async stepTicket({ key, site }: Ticket, to: FlowStep, _signal?: AbortSignal): Promise<void> {
    appendFileSync(this.path, `${JSON.stringify({ type: 'stepTicket', key, site, to })}\n`);
  }

  async assignTicket({ key, site }: Ticket, assignee: SprintPerson | null, _signal?: AbortSignal): Promise<void> {
    const write = { type: 'assignTicket', key, site, assignee: assignee?.accountId ?? null };
    appendFileSync(this.path, `${JSON.stringify(write)}\n`);
  }

  async sprintPeople(_ticket: Ticket, _sprint: string | null, _signal?: AbortSignal): Promise<SprintPerson[]> {
    return [...FAKE_SPRINT_PEOPLE];
  }
}
