import { z } from 'zod';
import type { SprintPerson } from '@shared/domain';
import { IDE_STATUS_LABEL, statusNames, type MoveTarget } from '@shared/statuses';
import type { Ticket } from '../../domain/tickets';
import { JIRA_READ, JIRA_TRANSITION } from './claude-ticket-closer';
import { runValidated, type ClaudeSourceDeps } from './structured';

const LIST_TRANSITIONS = 'listJiraIssueTransitions';
const MAX_TURNS = 6;
const TRANSITION_KEYS = new Set(['cloudId', 'issueIdOrKey', 'targetStatus', 'actionSource']);
const READ_KEYS = new Set(['name', 'cloudId', 'inputs', 'responseFields', 'view']);
const EDIT_KEYS = new Set(['cloudId', 'issueIdOrKey', 'fields', 'actionSource']);
export const JIRA_EDIT = 'mcp__claude_ai_Atlassian_MCP__editJiraIssue';

const outputSchema = z.object({
  moved: z.boolean().describe('True once Jira moved the ticket to the status asked for'),
  status: z.string().nullable().describe('The status Jira says the ticket landed in; null when unknown'),
  error: z
    .string()
    .nullable()
    .describe(
      "Why it could not be moved or assigned, in Jira's words, with the statuses it can move to; null when all went through",
    ),
  assigned: z.boolean().nullable().describe('When asked to assign it: true once Jira assigned it; else null'),
});

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const setKeys = (input: Record<string, unknown>) => Object.keys(input).filter((key) => input[key] !== undefined);

const quoted = (names: readonly string[]) => names.map((name) => `"${name}"`).join(' or ');

/**
 * Moves a ticket to In Review, In QA or Done, or what the owner's board calls it (Settings → Status translations),
 * through the owner's Atlassian connector, with the `ticket-mover` agent on the source model. The run may make that one
 * move on that one ticket, and list its transitions to find the board's name or explain a refusal. Given an assignee
 * (Move to In QA and Assign), it may then assign the ticket to that one person, once. Anything else is denied before
 * any permission rule (see SdkClaudeRunner).
 */
export class ClaudeTicketMover {
  constructor(private readonly deps: Pick<ClaudeSourceDeps, 'runner' | 'catalog' | 'settings'>) {}

  async moveTicket(ticket: Ticket, to: MoveTarget, signal: AbortSignal, assignee?: SprintPerson): Promise<void> {
    const label = IDE_STATUS_LABEL[to];
    const names = statusNames(to, this.deps.settings.get().statusTranslations);
    const isTarget = (value: unknown): boolean =>
      isObject(value) && setKeys(value).length === 1 && typeof value.name === 'string' && names.includes(value.name);
    let moved = false;
    let assigned = false;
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
          isTarget(input.targetStatus);
        return moved;
      }
      if (tool === JIRA_EDIT && assignee && moved && !assigned) {
        const fields = isObject(input.fields) ? input.fields : {};
        const to = isObject(fields.assignee) ? fields.assignee : {};
        assigned =
          input.issueIdOrKey === ticket.key &&
          input.cloudId === ticket.site &&
          setKeys(input).every((key) => EDIT_KEYS.has(key)) &&
          setKeys(fields).length === 1 &&
          setKeys(to).length === 1 &&
          to.accountId === assignee.accountId;
        return assigned;
      }
      return false;
    };
    const assign = assignee
      ? [
          `Once it has moved, assign it to ${assignee.displayName}: editJiraIssue with cloudId "${ticket.site}", issueIdOrKey "${ticket.key}" and fields {"assignee": {"accountId": "${assignee.accountId}"}}, and nothing else. If it did not move, do not assign it.`,
        ]
      : [];
    const list = `executeRead with name "${LIST_TRANSITIONS}", cloudId "${ticket.site}", inputs {"issueIdOrKey": "${ticket.key}"}`;
    const steps =
      names.length === 1
        ? [
            `Use transitionJiraIssue with issueIdOrKey "${ticket.key}" and targetStatus {"name": "${label}"}, and nothing else.`,
            `If Jira refuses, list its transitions (${list}) and report moved false with Jira's error and the statuses it can move to.`,
          ]
        : [
            `This board may call that status ${quoted(names)}. First list its transitions: ${list}.`,
            `Then use transitionJiraIssue with issueIdOrKey "${ticket.key}" and targetStatus {"name": <the one of those names a transition leads to, exactly as written above>}, and nothing else.`,
            "If no transition leads to any of them, change nothing and report moved false with the statuses it can move to. If Jira refuses, report moved false with Jira's error.",
          ];
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: this.deps.catalog.core('ticket-mover').prompt,
        prompt: [
          `Move the Jira ticket ${ticket.key} on the site ${ticket.site} (pass "${ticket.site}" as cloudId) to ${label}.`,
          ...steps,
          ...assign,
          assignee
            ? 'Then report whether it moved, the status it landed in, and whether it was assigned.'
            : 'Then report whether it moved and the status it landed in.',
        ].join('\n'),
        model: this.deps.settings.get().models.fetch,
        allowedTools: assignee ? [JIRA_READ, JIRA_TRANSITION, JIRA_EDIT] : [JIRA_READ, JIRA_TRANSITION],
        canUseTool: gate,
        maxTurns: MAX_TURNS,
        signal,
      },
      outputSchema,
    );
    if (!output.moved) throw new Error(output.error ?? `Jira did not move ${ticket.key} to ${label}.`);
    if (!moved) throw new Error(`Claude said it moved ${ticket.key}, but it was not moved to ${label}.`);
    if (output.status !== null && !names.includes(output.status)) {
      throw new Error(`${ticket.key} landed in ${output.status}, not ${label}.`);
    }
    if (assignee && (!assigned || output.assigned !== true)) {
      const why = output.error ? `: ${output.error}` : '.';
      throw new Error(`Moved ${ticket.key} to ${label}, but could not assign it to ${assignee.displayName}${why}`);
    }
  }
}
