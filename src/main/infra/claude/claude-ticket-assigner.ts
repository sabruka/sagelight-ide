import { z } from 'zod';
import type { SprintPerson } from '@shared/domain';
import type { TicketActions } from '../../domain/ports';
import type { Ticket } from '../../domain/tickets';
import { assigneeFields, isAssigneeEdit, JIRA_EDIT } from './claude-ticket-mover';
import { runValidated, type ClaudeSourceDeps } from './structured';

const MAX_TURNS = 4;

const outputSchema = z.object({
  assigned: z
    .boolean()
    .describe(
      'True once Jira made the change asked for, including setting the assignee to nobody when asked to unassign it',
    ),
  error: z.string().nullable().describe("Why it could not be assigned, in Jira's words; null when it was"),
});

/**
 * Assigns a ticket to one person on its sprint board, or to nobody (Unassigned), through the owner's Atlassian
 * connector, with the `ticket-mover` agent on the source model. The run may make that one edit on that one ticket, with
 * `fields` exactly `{"assignee": {"accountId": <id>}}` or `{"assignee": null}`, and nothing else; anything else is
 * denied before any permission rule (see SdkClaudeRunner).
 */
export class ClaudeTicketAssigner implements Pick<TicketActions, 'assignTicket'> {
  constructor(private readonly deps: Pick<ClaudeSourceDeps, 'runner' | 'catalog' | 'settings'>) {}

  async assignTicket(ticket: Ticket, assignee: SprintPerson | null, signal: AbortSignal): Promise<void> {
    let assigned = false;
    const gate = (tool: string, input: Record<string, unknown>): boolean => {
      if (tool !== JIRA_EDIT || assigned) return false;
      assigned = isAssigneeEdit(ticket, assignee, input);
      return assigned;
    };
    const ask = assignee
      ? `Assign the Jira ticket ${ticket.key} on the site ${ticket.site} (pass "${ticket.site}" as cloudId) to ${assignee.displayName}.`
      : `Unassign the Jira ticket ${ticket.key} on the site ${ticket.site} (pass "${ticket.site}" as cloudId), so nobody holds it.`;
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: this.deps.catalog.core('ticket-mover').prompt,
        prompt: [
          ask,
          'Do not move it.',
          `Use editJiraIssue with cloudId "${ticket.site}", issueIdOrKey "${ticket.key}" and fields ${assigneeFields(assignee)}, and nothing else.`,
          "If Jira refuses, report assigned false with Jira's error, word for word.",
          'Then report whether the assignment went through.',
        ].join('\n'),
        model: this.deps.settings.get().models.fetch,
        allowedTools: [JIRA_EDIT],
        canUseTool: gate,
        maxTurns: MAX_TURNS,
        signal,
      },
      outputSchema,
    );
    const verb = assignee ? 'assign' : 'unassign';
    const what = assignee ? `${ticket.key} to ${assignee.displayName}` : ticket.key;
    if (!output.assigned) throw new Error(output.error ?? `Jira did not ${verb} ${what}.`);
    if (!assigned) throw new Error(`Claude said it ${verb}ed ${what}, but it was not ${verb}ed.`);
  }
}
