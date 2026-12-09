import { z } from 'zod';
import { itemId, type IntakeItem, type IsoDate } from '@shared/domain';
import { fingerprint } from '../../domain/fingerprint';
import { JIRA_KEY, type JiraMetadata } from '../../domain/metadata';
import type { ItemSource } from '../../domain/ports';
import { localDate, runValidated, scout, type ClaudeSourceDeps } from './structured';

const issueSchema = z.object({
  key: z.string().regex(JIRA_KEY).describe('The issue key exactly as Jira returns it, e.g. ABC-123'),
  siteUrl: z
    .string()
    .regex(/^https:\/\/[a-z0-9.-]+\/?$/i)
    .describe('Base URL of the Jira site the issue lives on, e.g. https://example.atlassian.net'),
  title: z.string().min(1).describe("The issue's summary field"),
  summary: z.string().describe('One or two sentences on what is being asked of the owner'),
  status: z.string(),
  statusCategory: z
    .enum(['to-do', 'in-progress', 'done'])
    .nullable()
    .describe(
      'The status\'s category as Jira reports it (status.statusCategory): "To Do" is to-do, "In Progress" in-progress, "Done" done; null when Jira gives none',
    ),
  priority: z.string().nullable(),
  sprint: z.string().nullable().describe('Name of the open sprint the issue is in, or null'),
  due: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .describe('Due date as YYYY-MM-DD, or null'),
  updated: z
    .string()
    .refine((value) => !Number.isNaN(Date.parse(value)), 'must be an ISO 8601 date-time')
    .describe('Last-updated time as ISO 8601 with a timezone, e.g. 2026-12-05T10:15:30Z'),
  assignment: z.enum(['assigned', 'unassigned']),
});

/** The query whose result decides sprint membership: an issue's own sprint field also lists closed sprints. */
const OPEN_SPRINT_JQL = 'assignee = currentUser() AND sprint in openSprints() AND resolution = Unresolved';

const outputSchema = z.object({
  issues: z.array(issueSchema),
  sprintKeys: z
    .array(issueSchema.shape.key)
    .describe(`Every issue key the JQL \`${OPEN_SPRINT_JQL}\` returns, exactly as Jira returns them`),
  flaggedKeys: z
    .array(issueSchema.shape.key)
    .describe('The keys of the listed issues whose Flagged field is set, exactly as Jira returns them'),
});

/**
 * A sprint's first column can hold dozens of unassigned tickets (41 in the owner's live run, which took 87 s of the
 * 90 s budget). A short, priority-ordered list keeps the run fast and Intake about the owner's own work.
 */
const READY_LIMIT = 10;
/** Parked work: the owner never wants it in Intake. */
const ICEBOX = 'icebox';
const iced = (issue: JiraIssue) => issue.status.trim().toLowerCase() === ICEBOX;

const prompt = (today: string) => `Today is ${today}.

Find the Jira work that needs the owner's attention, in two groups. Leave out issues in the Icebox status in both (add \`AND status != Icebox\` to each search):

1. Unresolved issues assigned to the owner. Set "assignment" to "assigned".
2. Ready to pick up: unassigned issues in the first column (the "To Do" status category) of the owner's open sprint. Find that sprint from the owner's assigned issues (\`sprint in openSprints()\`), then search it, for example \`sprint = <id> AND assignee is EMPTY AND statusCategory = "To Do"\`. Set "assignment" to "unassigned". List at most ${READY_LIMIT}, highest priority first. Skip this group when the owner has no open sprint.

Then run the JQL \`${OPEN_SPRINT_JQL}\` and list every key it returns in "sprintKeys", even when you cannot see a sprint on the issue itself; an empty list when it returns nothing.

Then run \`key in (<every key you list>) AND Flagged is not EMPTY\` and list the keys it returns in "flaggedKeys"; an empty list when it returns nothing or you list no issues.

Give each issue's "statusCategory" from its status's category as Jira reports it, not from the status name. Set an issue's "sprint" to the name of its open sprint when you know it, else null.

For each issue give the key exactly as Jira returns it and the base URL of its site. Answer with the structured output only.`;

/** Shown when the sprint query found an issue but the model saw no sprint name. */
const OPEN_SPRINT = 'Open sprint';

export type JiraIssue = z.infer<typeof issueSchema>;

/**
 * Sprint membership from the query, not the issue's fields: an assigned issue is in the open sprint only when the
 * query returned it. A ready-to-pick-up ticket was found in the open sprint, so it always is.
 */
function sprintOf(issue: JiraIssue, sprintKeys: ReadonlySet<string>): string | null {
  const inSprint = issue.assignment === 'unassigned' || sprintKeys.has(issue.key);
  return inSprint ? issue.sprint || OPEN_SPRINT : null;
}

/** A Jira issue as an Intake item. The intake assistant builds its added tickets with it too. */
export function jiraItem(
  issue: JiraIssue,
  sprint: string | null,
  { flagged = false, assignedTo = null }: { flagged?: boolean; assignedTo?: string | null } = {},
): IntakeItem {
  const metadata: JiraMetadata = {
    key: issue.key,
    status: issue.status,
    statusCategory: issue.statusCategory,
    flagged,
    priority: issue.priority,
    sprint,
    due: issue.due,
    assignment: issue.assignment,
    assignedTo,
  };
  const updatedAt = new Date(issue.updated).toISOString() as IsoDate;
  return {
    id: itemId('jira', issue.key),
    kind: 'jira',
    sourceId: 'jira',
    externalId: issue.key,
    title: issue.title,
    summary: issue.summary,
    url: `${issue.siteUrl.replace(/\/$/, '')}/browse/${issue.key}`,
    workspaceKey: issue.key.slice(0, issue.key.lastIndexOf('-')),
    metadata,
    updatedAt,
    fingerprint: fingerprint({ updatedAt, metadata }),
  };
}

/**
 * Assigned unresolved issues plus "ready to pick up" tickets, never Icebox ones, through the owner's Atlassian connector, each marked
 * with its open sprint when it is in one.
 */
export class ClaudeJiraSource implements ItemSource {
  readonly id = 'jira';

  constructor(private readonly deps: ClaudeSourceDeps) {}

  async fetch(signal: AbortSignal): Promise<IntakeItem[]> {
    const agent = scout(this.deps.catalog, 'jira-scout');
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: prompt(localDate(this.deps.clock.now())),
        model: this.deps.settings.get().models.fetch,
        allowedTools: agent.tools,
        maxTurns: 40,
        signal,
      },
      outputSchema,
    );
    const wanted = output.issues.filter((issue) => !iced(issue));
    const assigned = wanted.filter((issue) => issue.assignment === 'assigned');
    const ready = wanted.filter((issue) => issue.assignment === 'unassigned').slice(0, READY_LIMIT);
    const sprintKeys = new Set(output.sprintKeys);
    const flaggedKeys = new Set(output.flaggedKeys);
    const items = [...assigned, ...ready].map((issue) =>
      // The scout lists only the owner's tickets and unassigned ones, so nobody else holds any of them.
      jiraItem(issue, sprintOf(issue, sprintKeys), { flagged: flaggedKeys.has(issue.key) }),
    );
    return [...new Map(items.map((item) => [item.id, item])).values()];
  }
}
