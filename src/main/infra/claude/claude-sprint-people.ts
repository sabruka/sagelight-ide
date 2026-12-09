import { z } from 'zod';
import type { SprintPerson } from '@shared/domain';
import type { Ticket } from '../../domain/tickets';
import { runValidated, type ClaudeSourceDeps } from './structured';

export const JIRA_SEARCH = 'mcp__claude_ai_Atlassian_MCP__searchJiraIssuesUsingJql';
const MAX_TURNS = 8;
const SEARCH_KEYS = new Set(['cloudId', 'jql', 'fields', 'maxResults', 'nextPageToken', 'view', 'actionSource']);

const outputSchema = z.object({
  people: z
    .array(
      z.object({
        accountId: z
          .string()
          .regex(/^[A-Za-z0-9:_-]{1,128}$/)
          .describe("The assignee's accountId, exactly as Jira gives it"),
        displayName: z.string().min(1).max(200).describe("The assignee's displayName"),
      }),
    )
    .describe('Everyone assigned an issue the search returned, each once'),
});

const setKeys = (input: Record<string, unknown>) => Object.keys(input).filter((key) => input[key] !== undefined);

/**
 * The search for a ticket's sprint board: the issues of its open sprint with someone on them, or, when the ticket names
 * no sprint, of its project's open sprints.
 */
export function sprintBoardJql(ticket: Pick<Ticket, 'key'>, sprint: string | null): string {
  if (sprint) return `sprint = "${sprint.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}" AND assignee is not EMPTY`;
  return `project = ${ticket.key.slice(0, ticket.key.lastIndexOf('-'))} AND sprint in openSprints() AND assignee is not EMPTY`;
}

/**
 * Who is on a ticket's sprint board: everyone assigned one of its issues, read through the owner's Atlassian connector
 * with that one search (any page of it) and nothing else. Sorted by name.
 */
export class ClaudeSprintPeople {
  constructor(private readonly deps: Pick<ClaudeSourceDeps, 'runner' | 'settings'>) {}

  async sprintPeople(ticket: Ticket, sprint: string | null, signal: AbortSignal): Promise<SprintPerson[]> {
    const jql = sprintBoardJql(ticket, sprint);
    const gate = (tool: string, input: Record<string, unknown>): boolean =>
      tool === JIRA_SEARCH &&
      input.cloudId === ticket.site &&
      input.jql === jql &&
      setKeys(input).every((key) => SEARCH_KEYS.has(key));
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt:
          'You list who is on a Jira sprint board for Sagelight, the owner’s work intake. You only read; you change nothing.',
        prompt: [
          `Use searchJiraIssuesUsingJql with cloudId "${ticket.site}", jql exactly ${JSON.stringify(jql)}, fields ["assignee"] and maxResults 100.`,
          'Page with nextPageToken until the last page, keeping the same jql. Use no other tool.',
          'Report each assignee once, with their accountId and displayName exactly as Jira gives them.',
        ].join('\n'),
        model: this.deps.settings.get().models.fetch,
        allowedTools: [JIRA_SEARCH],
        canUseTool: gate,
        maxTurns: MAX_TURNS,
        signal,
      },
      outputSchema,
    );
    const byId = new Map(output.people.map((person) => [person.accountId, person]));
    return [...byId.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
  }
}
