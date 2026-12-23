import { matchStatus, statusNames, type StatusTranslations } from '@shared/statuses';
import { z } from 'zod';
import { itemId, type AgentDefinition, type IntakeItem, type IsoDate, type ItemId } from '@shared/domain';
import { fingerprint } from '../../domain/fingerprint';
import { JIRA_KEY, type JiraMetadata } from '../../domain/metadata';
import type { ItemSource } from '../../domain/ports';
import { JiraUnavailable } from '../jira/jira-api';
import { OPEN_SPRINT, READY_LIMIT, settled } from '../jira/jira-rules';
import type { ApiRows, FoundTicket } from '../jira/jira-rows';
import { localDate, runValidated, scout, type ClaudeSourceDeps } from './structured';

const issueSchema = z.object({
  key: z.string().regex(JIRA_KEY).describe('The issue key exactly as Jira returns it, e.g. ABC-123'),
  siteUrl: z
    .string()
    .regex(/^https:\/\/[a-z0-9.-]+\/?$/i)
    .describe('Base URL of the Jira site the issue lives on, e.g. https://example.atlassian.net'),
  title: z.string().min(1).describe("The issue's summary field"),
  summary: z.string().describe('One or two sentences on what is being asked of the owner'),
  status: z.string().describe("The status's name exactly as Jira gives it (status.name), unchanged"),
  statusCategory: z
    .enum(['to-do', 'in-progress', 'done'])
    .nullable()
    .describe(
      'The status\'s category as Jira reports it (status.statusCategory): "To Do" is to-do, "In Progress" in-progress, "Done" done; null when Jira gives none',
    ),
  issueType: z
    .string()
    .nullable()
    .optional()
    .describe(
      "The issue type's name exactly as Jira gives it (issuetype.name), e.g. Story, Bug, Task; null when unknown",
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

/**
 * A ticket the owner added by hand, re-read on every refresh: whoever holds it now and whatever its status. Not "ready
 * to pick up" (that means unassigned in the open sprint's first column, which nobody checked), so no `assignment`.
 * `assignedTo` is null both when the owner holds it and when nobody does; `unassigned` tells them apart.
 */
const addedIssueSchema = issueSchema.omit({ assignment: true }).extend({
  assignedTo: z
    .string()
    .min(1)
    .nullable()
    .describe(
      "The assignee's display name when someone other than the owner (atlassianUserInfo) holds the issue; null when the owner holds it or it is unassigned",
    ),
  unassigned: z.boolean().describe('True when the issue has no assignee'),
});

/** The query whose result decides sprint membership: an issue's own sprint field also lists closed sprints. */
const OPEN_SPRINT_JQL = 'assignee = currentUser() AND sprint in openSprints() AND resolution = Unresolved';

export const outputSchema = z.object({
  issues: z.array(issueSchema),
  sprintKeys: z
    .array(issueSchema.shape.key)
    .describe(`Every issue key the JQL \`${OPEN_SPRINT_JQL}\` returns, exactly as Jira returns them`),
  mergedKeys: z
    .array(issueSchema.shape.key)
    .describe(
      'The keys of the listed issues whose Development field shows their pull requests merged (state MERGED), exactly as Jira returns them',
    ),
  flaggedKeys: z
    .array(issueSchema.shape.key)
    .describe('The keys of the listed issues whose Flagged field is set, exactly as Jira returns them'),
  addedIssues: z.array(addedIssueSchema).describe('The tickets the owner added by hand, each once'),
});

/** What the scout returns when the API fills every field: only enough to find each ticket, and its one-liner. */
export const slimSchema = z.object({
  issues: z.array(issueSchema.pick({ key: true, siteUrl: true, assignment: true, summary: true })),
});

/** Parked work, Icebox or what the owner's board calls it: the owner never wants it in Intake. */
const iced = (issue: Pick<JiraIssue, 'status'>, translations: StatusTranslations) =>
  matchStatus(issue.status, translations) === 'icebox';

/** The JQL that leaves out every name for Icebox. Settings refuses a name with a quote or backslash in it. */
const icebox = (translations: StatusTranslations) =>
  `status not in (${statusNames('icebox', translations)
    .map((name) => `"${name}"`)
    .join(', ')})`;

/** The JQL that re-reads the owner's own tickets: every one added by hand, and the unresolved ones they worked on. */
export function revisitJql(added: readonly string[], worked: readonly string[]): string | null {
  const clauses = [
    ...(added.length > 0 ? [`key in (${added.join(', ')})`] : []),
    ...(worked.length > 0 ? [`(key in (${worked.join(', ')}) AND statusCategory != Done)`] : []),
  ];
  return clauses.length > 0 ? clauses.join(' OR ') : null;
}

const addedStep = (added: readonly string[], worked: readonly string[]) => {
  const jql = revisitJql(added, worked);
  return jql === null
    ? 'The owner added no tickets by hand and worked on none: give "addedIssues" as an empty list.'
    : `Then fetch the tickets the owner added to Intake by hand, whoever holds them and whatever their status, Icebox and done ones included, and the unresolved ones they worked on, whoever holds them now: \`${jql}\`. List each in "addedIssues", with "assignedTo" naming the assignee when it is someone other than the owner, and "unassigned" true when nobody holds it. Leave out a key Jira cannot find.`;
};

/** The scout's two groups, the same in the full and the slim prompt. */
const groups = (
  translations: StatusTranslations,
) => `Find the Jira work that needs the owner's attention, in two groups. Leave out issues in the Icebox status in both (add \`AND ${icebox(translations)}\` to each search):

1. Unresolved issues assigned to the owner. Set "assignment" to "assigned".
2. Ready to pick up: unassigned issues in the first column (the "To Do" status category) of the owner's open sprint. Find that sprint from the owner's assigned issues (\`sprint in openSprints()\`), then search it, for example \`sprint = <id> AND assignee is EMPTY AND statusCategory = "To Do"\`. Set "assignment" to "unassigned". List at most ${READY_LIMIT}, highest priority first. Skip this group when the owner has no open sprint.`;

const prompt = (
  today: string,
  addedKeys: readonly string[],
  workedKeys: readonly string[],
  translations: StatusTranslations,
) => `Today is ${today}.

${groups(translations)}

Then run the JQL \`${OPEN_SPRINT_JQL}\` and list every key it returns in "sprintKeys", even when you cannot see a sprint on the issue itself; an empty list when it returns nothing.

${addedStep(addedKeys, workedKeys)}

Then run \`key in (<every key you list, added ones too>) AND Flagged is not EMPTY\` and list the keys it returns in "flaggedKeys"; an empty list when it returns nothing or you list no issues.

Then read the Development field of every key you list: the summary Jira keeps of the pull requests GitHub links to the ticket, for example \`{pullrequest={dataType=pullrequest, state=MERGED, stateCount=2}, …}\`. Fetch it by name if a search leaves it out. List in "mergedKeys" the keys whose pull request state is MERGED; leave out ones with no pull requests, or whose state is OPEN or DECLINED. An empty list when none.

Give each issue's "status" as its status's name exactly as Jira gives it, unchanged. Give each issue's "statusCategory" from its status's category as Jira reports it, not from the status name. Set an issue's "sprint" to the name of its open sprint when you know it, else null.

For each issue give the key exactly as Jira returns it and the base URL of its site. Answer with the structured output only.`;

/** The slim prompt: the scout only finds the tickets; Sagelight reads their fields through Jira's API. */
const slimPrompt = (today: string, translations: StatusTranslations) => `Today is ${today}.

${groups(translations)}

For each issue give its key, siteUrl, assignment and summary only: the key exactly as Jira returns it, the base URL of its site, and one or two sentences on what is being asked of the owner. Do not report each issue's sprint, flag or Development field; use the open sprint only to find the ready-to-pick-up group. Do not look up the tickets the owner added by hand or worked on: Sagelight reads those itself. Answer with the structured output only.`;

/** One ticket read again on its own: what a full run learns of it across its several searches. */
const oneSchema = addedIssueSchema.extend({
  inOpenSprint: z.boolean().describe('True when the JQL `key = <key> AND sprint in openSprints()` returns it'),
  flagged: z.boolean().describe("True when the issue's Flagged field is set"),
  merged: z.boolean().describe("True when the issue's Development field shows its pull requests merged (state MERGED)"),
});

const onePrompt = (today: string, key: string) => `Today is ${today}.

Read the Jira issue ${key} and nothing else. Give its "status" as its status's name exactly as Jira gives it, unchanged, and its "statusCategory" from its status's category as Jira reports it. Set "assignedTo" to the assignee's display name when someone other than the owner (atlassianUserInfo) holds it, else null; "unassigned" to true when nobody holds it.

Run \`key = ${key} AND sprint in openSprints()\`: set "inOpenSprint" to whether it returns the issue, and "sprint" to the name of that open sprint when you know it, else null.

Set "flagged" to whether its Flagged field is set. Read its Development field (fetch it by name if the issue leaves it out), the summary Jira keeps of the pull requests GitHub links to it, for example \`{pullrequest={dataType=pullrequest, state=MERGED, stateCount=2}, …}\`: set "merged" to whether the pull request state is MERGED.

Give the key exactly as Jira returns it and the base URL of its site. Answer with the structured output only.`;

/** Several tickets read again in one run, each as `oneSchema` reads one: the slim run's fallback. */
export const manySchema = z.object({ issues: z.array(oneSchema) });

const manyPrompt = (today: string, keys: readonly string[]) => `Today is ${today}.

Read the Jira issues ${keys.join(', ')} and nothing else, for example with \`key in (${keys.join(', ')})\`. Leave out a key Jira cannot find. Give each issue's "status" as its status's name exactly as Jira gives it, unchanged, and its "statusCategory" from its status's category as Jira reports it. Set "assignedTo" to the assignee's display name when someone other than the owner (atlassianUserInfo) holds it, else null; "unassigned" to true when nobody holds it.

Run \`key in (${keys.join(', ')}) AND sprint in openSprints()\`: set each issue's "inOpenSprint" to whether it returns the issue, and "sprint" to the name of that open sprint when you know it, else null.

Set each issue's "flagged" to whether its Flagged field is set. Read each issue's Development field (fetch it by name if the issue leaves it out), the summary Jira keeps of the pull requests GitHub links to it, for example \`{pullrequest={dataType=pullrequest, state=MERGED, stateCount=2}, …}\`: set "merged" to whether the pull request state is MERGED.

Give each key exactly as Jira returns it and the base URL of its site. Answer with the structured output only.`;

export type JiraIssue = z.infer<typeof issueSchema>;
type AddedIssue = z.infer<typeof addedIssueSchema>;
type OneIssue = z.infer<typeof oneSchema>;

/**
 * A ticket read on its own as an Intake item, by the same rules as the API's `apiItem`. Unassigned only when it was
 * ready to pick up and nobody holds it yet; in the open sprint only when the owner holds it or it is that ready ticket.
 * A summary from elsewhere (the scout's, the row's) wins over the one this read wrote.
 */
function oneItem(output: OneIssue, context: Pick<FoundTicket, 'ready' | 'summary'>): IntakeItem {
  const { assignedTo, unassigned, inOpenSprint, flagged, merged, ...fields } = output;
  const issue: JiraIssue = {
    ...fields,
    summary: context.summary || fields.summary,
    assignment: context.ready && unassigned ? 'unassigned' : 'assigned',
  };
  const heldByOwner = assignedTo === null && !unassigned;
  const inSprint = inOpenSprint && (heldByOwner || issue.assignment === 'unassigned');
  return jiraItem(issue, inSprint ? issue.sprint || OPEN_SPRINT : null, {
    flagged,
    merged,
    assignedTo,
    noAssignee: unassigned,
  });
}

/** At most READY_LIMIT tickets still ready to pick up, the first ones; every other ticket. */
function withinReadyLimit(items: readonly IntakeItem[]): IntakeItem[] {
  let ready = 0;
  return items.filter((item) => (item.metadata as JiraMetadata).assignment !== 'unassigned' || ready++ < READY_LIMIT);
}

/**
 * Sprint membership from the query, not the issue's fields: an assigned issue is in the open sprint only when the
 * query returned it. A ready-to-pick-up ticket was found in the open sprint, so it always is.
 */
function sprintOf(issue: JiraIssue, sprintKeys: ReadonlySet<string>): string | null {
  const inSprint = issue.assignment === 'unassigned' || sprintKeys.has(issue.key);
  return inSprint ? issue.sprint || OPEN_SPRINT : null;
}

/**
 * A Jira issue as an Intake item. The intake assistant builds its added tickets with it too. `noAssignee` says Jira
 * reports no assignee; a ready ticket has none, so it defaults to whether the issue is ready to pick up.
 */
export function jiraItem(
  issue: JiraIssue,
  sprint: string | null,
  {
    flagged = false,
    assignedTo = null,
    merged = false,
    noAssignee = issue.assignment === 'unassigned',
  }: { flagged?: boolean; assignedTo?: string | null; merged?: boolean; noAssignee?: boolean } = {},
): IntakeItem {
  const metadata: JiraMetadata = {
    key: issue.key,
    status: issue.status,
    statusCategory: issue.statusCategory,
    issueType: issue.issueType ?? null,
    flagged,
    pullRequestsMerged: merged,
    priority: issue.priority,
    sprint,
    due: issue.due,
    assignment: issue.assignment,
    assignedTo,
    noAssignee,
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
 * with its open sprint when it is in one. The tickets the owner added by hand come back too, re-read, so a ticket handed
 * to someone else says who holds it instead of keeping the copy from when it was added.
 */
export class ClaudeJiraSource implements ItemSource {
  readonly id = 'jira';

  constructor(
    private readonly deps: ClaudeSourceDeps,
    /** The keys of the Jira tickets the owner added by hand, read on every fetch. */
    private readonly addedKeys: () => readonly string[] = () => [],
    /**
     * The keys of the tickets the owner worked on, re-read while unresolved, so one handed to someone else stays in
     * Intake (with its yellow dot) instead of dropping out with the owner's assigned list.
     */
    private readonly workedKeys: () => readonly string[] = () => [],
    private readonly options: { rows?: ApiRows; knownItem?: (id: ItemId) => IntakeItem | null } = {},
  ) {}

  /** Why the Jira API could not serve the latest read, when Claude stood in. */
  notice = (): string | null => this.options.rows?.notice() ?? null;

  /** The added keys, and the worked-on ones not added; only well-formed keys reach the JQL. */
  private revisitKeys(): { addedKeys: string[]; workedKeys: string[] } {
    const addedKeys = [...new Set(this.addedKeys())].filter((key) => JIRA_KEY.test(key));
    const added = new Set(addedKeys);
    const workedKeys = [...new Set(this.workedKeys())].filter((key) => JIRA_KEY.test(key) && !added.has(key));
    return { addedKeys, workedKeys };
  }

  async fetch(signal: AbortSignal): Promise<IntakeItem[]> {
    const agent = scout(this.deps.catalog, 'jira-scout');
    const { rows } = this.options;
    if (rows && (await rows.ready(signal))) return this.fetchSlim(rows, agent, signal);
    const translations = this.deps.settings.get().statusTranslations;
    const { addedKeys, workedKeys } = this.revisitKeys();
    const added = new Set(addedKeys);
    const worked = new Set(workedKeys);
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: prompt(localDate(this.deps.clock.now()), addedKeys, workedKeys, translations),
        model: this.deps.settings.get().models.fetch,
        allowedTools: agent.tools,
        maxTurns: 40,
        signal,
      },
      outputSchema,
    );
    const wanted = output.issues.filter((issue) => !iced(issue, translations));
    const assigned = wanted.filter((issue) => issue.assignment === 'assigned');
    const ready = wanted.filter((issue) => issue.assignment === 'unassigned').slice(0, READY_LIMIT);
    const sprintKeys = new Set(output.sprintKeys);
    const flaggedKeys = new Set(output.flaggedKeys);
    const mergedKeys = new Set(output.mergedKeys);
    const items = [...assigned, ...ready].map((issue) =>
      // The scout lists only the owner's tickets and unassigned ones, so nobody else holds any of them.
      jiraItem(issue, sprintOf(issue, sprintKeys), {
        flagged: flaggedKeys.has(issue.key),
        merged: mergedKeys.has(issue.key),
      }),
    );
    // An added ticket the owner's own lists already hold keeps that copy; one they dropped (Icebox, past the ready
    // limit) still comes back as added.
    const listed = new Set([...assigned, ...ready].map((issue) => issue.key));
    // A ticket the owner only worked on drops out once it is finished or parked, whatever Jira's category says.
    const revisited = output.addedIssues
      .filter((issue) => !listed.has(issue.key))
      .filter(
        (issue) =>
          added.has(issue.key) || (worked.has(issue.key) && !settled(issue.status, issue.statusCategory, translations)),
      )
      .map(({ assignedTo, unassigned, ...fields }: AddedIssue) => {
        const issue: JiraIssue = { ...fields, assignment: 'assigned' };
        return jiraItem(issue, sprintOf(issue, sprintKeys), {
          flagged: flaggedKeys.has(issue.key),
          merged: mergedKeys.has(issue.key),
          assignedTo,
          noAssignee: unassigned,
        });
      });
    return [...new Map([...items, ...revisited].map((item) => [item.id, item])).values()];
  }

  /**
   * The scout only finds tickets; Jira's API reads them and the owner's added and worked-on ones. A ticket on another
   * site, or every one when the API stops answering, is read with Claude instead, by the same rules.
   */
  private async fetchSlim(rows: ApiRows, agent: AgentDefinition, signal: AbortSignal): Promise<IntakeItem[]> {
    const { models, statusTranslations } = this.deps.settings.get();
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: slimPrompt(localDate(this.deps.clock.now()), statusTranslations),
        model: models.fetch,
        allowedTools: agent.tools,
        maxTurns: 25,
        signal,
      },
      slimSchema,
    );
    const { addedKeys, workedKeys } = this.revisitKeys();
    const added = new Set(addedKeys);
    const worked = new Set(workedKeys);
    // Each ticket once, with the URL that says which site it is on: the scout's, else its row's (none: the configured site).
    const tickets = new Map<string, { ticket: FoundTicket; url: string | null }>();
    for (const issue of output.issues) {
      if (tickets.has(issue.key)) continue;
      const ticket = {
        key: issue.key,
        ready: issue.assignment === 'unassigned',
        summary: issue.summary,
        added: added.has(issue.key),
        worked: worked.has(issue.key),
      };
      tickets.set(issue.key, { ticket, url: issue.siteUrl });
    }
    for (const key of [...addedKeys, ...workedKeys]) {
      if (tickets.has(key)) continue;
      const row = this.options.knownItem?.(itemId('jira', key)) ?? null;
      const ticket = {
        key,
        ready: false,
        summary: row?.summary || null,
        added: added.has(key),
        worked: worked.has(key),
      };
      tickets.set(key, { ticket, url: row?.url ?? null });
    }
    const onSite: FoundTicket[] = [];
    const offSite: FoundTicket[] = [];
    for (const { ticket, url } of tickets.values()) (url === null || rows.onSite(url) ? onSite : offSite).push(ticket);

    let fromApi: IntakeItem[] = [];
    let byClaude = offSite;
    if (onSite.length > 0) {
      try {
        fromApi = await rows.build(onSite, signal);
      } catch (error) {
        // Only an unavailable API falls back; Jira's own refusal and a caller's abort fail the refresh.
        if (!(error instanceof JiraUnavailable)) throw error;
        byClaude = [...onSite, ...offSite];
      }
    }
    const fromClaude = byClaude.length > 0 ? await this.readWithClaude(byClaude, signal) : [];
    return withinReadyLimit([...new Map([...fromApi, ...fromClaude].map((item) => [item.id, item])).values()]);
  }

  /**
   * The found tickets read with Claude in one run, by today's rules: Icebox only when added, worked-on ones until they
   * are settled, added ones always.
   */
  private async readWithClaude(tickets: readonly FoundTicket[], signal: AbortSignal): Promise<IntakeItem[]> {
    const agent = scout(this.deps.catalog, 'jira-scout');
    const { models, statusTranslations } = this.deps.settings.get();
    const asked = new Map(tickets.map((ticket) => [ticket.key, ticket]));
    const keys = [...asked.keys()];
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: manyPrompt(localDate(this.deps.clock.now()), keys),
        model: models.fetch,
        allowedTools: agent.tools,
        maxTurns: 30,
        signal,
      },
      manySchema.refine((answer) => answer.issues.every((issue) => asked.has(issue.key)), {
        message: `every key must be one of ${keys.join(', ')}`,
        path: ['issues'],
      }),
    );
    return output.issues.flatMap((issue) => {
      const ticket = asked.get(issue.key)!;
      const gone =
        iced(issue, statusTranslations) ||
        (ticket.worked && settled(issue.status, issue.statusCategory, statusTranslations));
      return !ticket.added && gone ? [] : [oneItem(issue, ticket)];
    });
  }

  /**
   * Reads one ticket again: its status, who holds it, its sprint, flag and merged PRs. Null once it is done, Won't Do
   * or in the Icebox, by Jira's category or the owner's translations; Intake keeps one the owner added regardless.
   */
  async fetchOne(item: IntakeItem, signal: AbortSignal): Promise<IntakeItem | null> {
    const key = item.externalId;
    if (item.kind !== 'jira' || !JIRA_KEY.test(key)) throw new Error(`Not a Jira ticket: ${key}`);
    const { rows } = this.options;
    if (rows?.handles(item)) {
      try {
        return (await rows.refresh([item], signal)).get(item.id) ?? null;
      } catch (error) {
        // Only an unavailable API falls back; Jira's own refusal and a caller's abort surface as they are.
        if (!(error instanceof JiraUnavailable)) throw error;
      }
    }
    const agent = scout(this.deps.catalog, 'jira-scout');
    const { models, statusTranslations } = this.deps.settings.get();
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: onePrompt(localDate(this.deps.clock.now()), key),
        model: models.fetch,
        allowedTools: agent.tools,
        maxTurns: 12,
        signal,
      },
      oneSchema.refine((issue) => issue.key === key, { message: `key must be ${key}`, path: ['key'] }),
    );
    if (settled(output.status, output.statusCategory, statusTranslations)) return null;
    // A ticket nobody holds stays ready only if its row was; the row's summary wins over the one this read wrote.
    return oneItem(output, { ready: item.metadata.assignment === 'unassigned', summary: item.summary || null });
  }
}
