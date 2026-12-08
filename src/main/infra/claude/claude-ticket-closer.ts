import { z } from 'zod';
import type { TicketActions } from '../../domain/ports';
import type { Ticket } from '../../domain/tickets';
import { runValidated, type ClaudeSourceDeps } from './structured';

export const JIRA_COMMENT = 'mcp__claude_ai_Atlassian_MCP__addOrEditJiraIssueComment';
export const JIRA_TRANSITION = 'mcp__claude_ai_Atlassian_MCP__transitionJiraIssue';
/** The workflow status, as Jira names it. */
export const WONT_DO = "Won't Do";

const MAX_TURNS = 6;
/** The inputs each call may set; anything else (an edit, a sprint move, a field) is refused. */
const COMMENT_KEYS = new Set(['cloudId', 'issueIdOrKey', 'commentBody', 'contentFormat', 'actionSource']);
const TRANSITION_KEYS = new Set(['cloudId', 'issueIdOrKey', 'targetStatus', 'transition', 'actionSource']);

const outputSchema = z.object({
  closed: z.boolean().describe(`True once Jira moved the ticket to ${WONT_DO}`),
  status: z.string().nullable().describe('The status Jira says the ticket landed in; null when unknown'),
  error: z.string().nullable().describe("Why it could not be closed, in Jira's words; null when it was"),
});

/** The input's set keys: a key holding `undefined` counts as absent. */
const setKeys = (input: Record<string, unknown>) => Object.keys(input).filter((key) => input[key] !== undefined);

/** True for `{ name: "Won't Do" }` and nothing else. */
const isWontDo = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  Object.keys(value).length === 1 &&
  (value as { name?: unknown }).name === WONT_DO;

/**
 * Posts the owner's comment on a ticket, then moves it to Won't Do, through the owner's Atlassian connector, with the
 * `ticket-closer` agent on the source model. The run may only post that one comment, character for character, on that
 * ticket, then make that one move. Anything else is denied before any permission rule (see SdkClaudeRunner).
 */
export class ClaudeTicketCloser implements TicketActions {
  constructor(private readonly deps: Pick<ClaudeSourceDeps, 'runner' | 'catalog' | 'settings'>) {}

  async closeWontDo(ticket: Ticket, comment: string, signal: AbortSignal): Promise<void> {
    let commented = false;
    let moved = false;
    const onTicket = (input: Record<string, unknown>) =>
      input.issueIdOrKey === ticket.key && input.cloudId === ticket.site;
    const gate = (tool: string, input: Record<string, unknown>): boolean => {
      if (tool === JIRA_COMMENT && !commented) {
        commented =
          onTicket(input) &&
          setKeys(input).every((key) => COMMENT_KEYS.has(key)) &&
          input.commentBody === comment &&
          (input.contentFormat === undefined || input.contentFormat === 'markdown');
        return commented;
      }
      if (tool === JIRA_TRANSITION && commented && !moved) {
        const keys = setKeys(input);
        const target = keys.filter((key) => key === 'targetStatus' || key === 'transition');
        moved =
          onTicket(input) &&
          keys.every((key) => TRANSITION_KEYS.has(key)) &&
          target.length === 1 &&
          isWontDo(input[target[0]!]);
        return moved;
      }
      return false;
    };
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: this.deps.catalog.core('ticket-closer').prompt,
        prompt: [
          `Close the Jira ticket ${ticket.key} on the site ${ticket.site} (pass "${ticket.site}" as cloudId) as ${WONT_DO}.`,
          'First post this comment on it, exactly as written between the lines, with nothing added or changed:',
          '---',
          comment,
          '---',
          `Then move it with targetStatus {"name": "${WONT_DO}"}. Then report whether it was closed.`,
        ].join('\n'),
        model: this.deps.settings.get().models.fetch,
        allowedTools: [JIRA_COMMENT, JIRA_TRANSITION],
        canUseTool: gate,
        maxTurns: MAX_TURNS,
        signal,
      },
      outputSchema,
    );
    if (!output.closed) throw new Error(output.error ?? `Jira did not close ${ticket.key}.`);
    if (!moved) throw new Error(`Claude said it closed ${ticket.key}, but it was not moved to Won’t Do.`);
  }
}
