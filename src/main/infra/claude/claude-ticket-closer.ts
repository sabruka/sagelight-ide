import { z } from 'zod';
import type { TicketActions } from '../../domain/ports';
import type { Ticket } from '../../domain/tickets';
import { runValidated, type ClaudeSourceDeps } from './structured';

export const JIRA_COMMENT = 'mcp__claude_ai_Atlassian_MCP__addOrEditJiraIssueComment';
export const JIRA_TRANSITION = 'mcp__claude_ai_Atlassian_MCP__transitionJiraIssue';
/** The connector's read-only operations; the run may use it only to list the ticket's transitions. */
export const JIRA_READ = 'mcp__claude_ai_Atlassian_MCP__executeRead';
const LIST_TRANSITIONS = 'listJiraIssueTransitions';
/** The workflow status, or else the resolution on the done transition, as Jira names it. */
export const WONT_DO = "Won't Do";

const MAX_TURNS = 8;
/** The inputs each call may set; anything else (an edit, a sprint move, a field) is refused. */
const COMMENT_KEYS = new Set(['cloudId', 'issueIdOrKey', 'commentBody', 'contentFormat', 'actionSource']);
const TRANSITION_KEYS = new Set(['cloudId', 'issueIdOrKey', 'targetStatus', 'transition', 'fields', 'actionSource']);
const READ_KEYS = new Set(['name', 'cloudId', 'inputs', 'responseFields', 'view']);

const outputSchema = z.object({
  closed: z
    .boolean()
    .describe(`True once Jira moved the ticket to ${WONT_DO}, or to done with the ${WONT_DO} resolution`),
  status: z.string().nullable().describe('The status Jira says the ticket landed in; null when unknown'),
  resolution: z.string().nullable().describe('The resolution the move set; null when it set none'),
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

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** `{ id: "81" }` or `{ name: "*DONE*" }`: one transition or status, by id or name. */
const isSelector = (value: unknown): boolean =>
  isObject(value) &&
  setKeys(value).length === 1 &&
  ['id', 'name'].some((key) => typeof value[key] === 'string' && value[key] !== '');

/** Exactly one field, the resolution (by name, key or id), set to Won't Do as text or as an option. */
const isWontDoResolution = (fields: unknown): boolean => {
  if (!Array.isArray(fields) || fields.length !== 1 || !isObject(fields[0])) return false;
  const field = fields[0];
  const selectors = setKeys(field).filter((key) => key !== 'value');
  return (
    selectors.length === 1 &&
    ['name', 'key', 'id'].includes(selectors[0]!) &&
    String(field[selectors[0]!]).toLowerCase() === 'resolution' &&
    (field.value === WONT_DO || isWontDo(field.value))
  );
};

/**
 * Posts the owner's comment on a ticket, then moves it to Won't Do, through the owner's Atlassian connector, with the
 * `ticket-closer` agent on the source model. A workflow with no Won't Do status (CROW's) closes through its done
 * transition with the Won't Do resolution instead. The run may only list that ticket's transitions, post that one
 * comment, character for character, then make that one move. Anything else is denied before any permission rule (see
 * SdkClaudeRunner).
 */
export class ClaudeTicketCloser implements Pick<TicketActions, 'closeWontDo'> {
  constructor(private readonly deps: Pick<ClaudeSourceDeps, 'runner' | 'catalog' | 'settings'>) {}

  async closeWontDo(ticket: Ticket, comment: string, signal: AbortSignal): Promise<void> {
    let commented = false;
    let moved = false;
    const onTicket = (input: Record<string, unknown>) =>
      input.issueIdOrKey === ticket.key && input.cloudId === ticket.site;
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
        const to = target.length === 1 ? input[target[0]!] : undefined;
        moved =
          onTicket(input) &&
          keys.every((key) => TRANSITION_KEYS.has(key)) &&
          target.length === 1 &&
          (input.fields === undefined ? isWontDo(to) : isSelector(to) && isWontDoResolution(input.fields));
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
          `First list its transitions: executeRead with name "${LIST_TRANSITIONS}", cloudId "${ticket.site}", inputs {"issueIdOrKey": "${ticket.key}", "expand": "transitions.fields"}.`,
          `If none leads to a status named "${WONT_DO}" and no transition into a done-category status offers the Resolution "${WONT_DO}", post nothing, change nothing, and report closed false with why.`,
          'Otherwise post this comment on it, exactly as written between the lines, with nothing added or changed:',
          '---',
          comment,
          '---',
          `Then move it: when a transition leads to a status named "${WONT_DO}", with targetStatus {"name": "${WONT_DO}"}; otherwise with transition {"id": "<the done transition's id>"} and fields [{"name": "Resolution", "value": {"name": "${WONT_DO}"}}], and nothing else.`,
          'Then report whether it was closed, the status it landed in and the resolution the move set.',
        ].join('\n'),
        model: this.deps.settings.get().models.fetch,
        allowedTools: [JIRA_READ, JIRA_COMMENT, JIRA_TRANSITION],
        canUseTool: gate,
        maxTurns: MAX_TURNS,
        signal,
      },
      outputSchema,
    );
    if (!output.closed) throw new Error(output.error ?? `Jira did not close ${ticket.key}.`);
    if (!moved) throw new Error(`Claude said it closed ${ticket.key}, but it was not moved to Won’t Do.`);
    if (output.status !== WONT_DO && output.resolution !== WONT_DO) {
      throw new Error(
        `${ticket.key} landed in ${output.status ?? 'an unknown status'} with resolution ${output.resolution ?? 'none'}, not ${WONT_DO}.`,
      );
    }
  }
}
