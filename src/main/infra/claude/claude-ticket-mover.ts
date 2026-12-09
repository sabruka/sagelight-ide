import { z } from 'zod';
import type { Ticket } from '../../domain/tickets';
import { JIRA_READ, JIRA_TRANSITION } from './claude-ticket-closer';
import { runValidated, type ClaudeSourceDeps } from './structured';

/** The status Move Ticket to In Review moves to, as Jira names it. */
export const IN_REVIEW = 'In Review';

const LIST_TRANSITIONS = 'listJiraIssueTransitions';
const MAX_TURNS = 6;
const TRANSITION_KEYS = new Set(['cloudId', 'issueIdOrKey', 'targetStatus', 'actionSource']);
const READ_KEYS = new Set(['name', 'cloudId', 'inputs', 'responseFields', 'view']);

const outputSchema = z.object({
  moved: z.boolean().describe(`True once Jira moved the ticket to ${IN_REVIEW}`),
  status: z.string().nullable().describe('The status Jira says the ticket landed in; null when unknown'),
  error: z
    .string()
    .nullable()
    .describe("Why it could not be moved, in Jira's words, with the statuses it can move to; null when it was"),
});

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const setKeys = (input: Record<string, unknown>) => Object.keys(input).filter((key) => input[key] !== undefined);

/** True for `{ name: "In Review" }` and nothing else. */
const isInReview = (value: unknown): boolean =>
  isObject(value) && setKeys(value).length === 1 && value.name === IN_REVIEW;

/**
 * Moves a ticket to In Review through the owner's Atlassian connector, with the `ticket-mover` agent on the source
 * model. The run may make that one move on that one ticket, and list its transitions to explain a refusal. Anything
 * else is denied before any permission rule (see SdkClaudeRunner).
 */
export class ClaudeTicketMover {
  constructor(private readonly deps: Pick<ClaudeSourceDeps, 'runner' | 'catalog' | 'settings'>) {}

  async moveToInReview(ticket: Ticket, signal: AbortSignal): Promise<void> {
    let moved = false;
    const gate = (tool: string, input: Record<string, unknown>): boolean => {
      if (tool === JIRA_READ) {
        const inputs = isObject(input.inputs) ? input.inputs : {};
        return (
          input.name === LIST_TRANSITIONS &&
          setKeys(input).every((key) => READ_KEYS.has(key)) &&
          inputs.issueIdOrKey === ticket.key &&
          (input.cloudId ?? inputs.cloudId) === ticket.site
        );
      }
      if (tool === JIRA_TRANSITION && !moved) {
        moved =
          input.issueIdOrKey === ticket.key &&
          input.cloudId === ticket.site &&
          setKeys(input).every((key) => TRANSITION_KEYS.has(key)) &&
          isInReview(input.targetStatus);
        return moved;
      }
      return false;
    };
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: this.deps.catalog.core('ticket-mover').prompt,
        prompt: [
          `Move the Jira ticket ${ticket.key} on the site ${ticket.site} (pass "${ticket.site}" as cloudId) to ${IN_REVIEW}.`,
          `Use transitionJiraIssue with issueIdOrKey "${ticket.key}" and targetStatus {"name": "${IN_REVIEW}"}, and nothing else.`,
          `If Jira refuses, list its transitions: executeRead with name "${LIST_TRANSITIONS}", cloudId "${ticket.site}", inputs {"issueIdOrKey": "${ticket.key}"}, and report moved false with Jira's error and the statuses it can move to.`,
          'Then report whether it moved and the status it landed in.',
        ].join('\n'),
        model: this.deps.settings.get().models.fetch,
        allowedTools: [JIRA_READ, JIRA_TRANSITION],
        canUseTool: gate,
        maxTurns: MAX_TURNS,
        signal,
      },
      outputSchema,
    );
    if (!output.moved) throw new Error(output.error ?? `Jira did not move ${ticket.key} to ${IN_REVIEW}.`);
    if (!moved) throw new Error(`Claude said it moved ${ticket.key}, but it was not moved to ${IN_REVIEW}.`);
    if (output.status !== null && output.status !== IN_REVIEW) {
      throw new Error(`${ticket.key} landed in ${output.status}, not ${IN_REVIEW}.`);
    }
  }
}
