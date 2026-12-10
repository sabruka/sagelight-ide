import { z } from 'zod';
import { EPIC_KEY, type EpicFacts, type EpicMatch } from '@shared/planning';
import { keepLinks } from '@shared/planning-links';
import { jqlText } from '../planning/api-planning-reader';
import { runValidated, scout, type ClaudeSourceDeps } from './structured';

const TOOL = 'mcp__claude_ai_Atlassian_MCP__';
export const ATLASSIAN_SITES = `${TOOL}getAccessibleAtlassianResources`;
export const JIRA_SEARCH = `${TOOL}searchJiraIssuesUsingJql`;
export const JIRA_ISSUE = `${TOOL}getJiraIssue`;
export const JIRA_CREATE = `${TOOL}createJiraIssue`;
const READS = [ATLASSIAN_SITES, JIRA_SEARCH, JIRA_ISSUE];
/** The inputs a create may set; a description, an assignee or any other field is refused. */
const CREATE_KEYS = new Set(['cloudId', 'projectKey', 'issueTypeName', 'summary']);

const READ_TURNS = 8;
const CREATE_TURNS = 4;
const MATCHES = 10;

const category = z
  .enum(['new', 'indeterminate', 'done'])
  .nullable()
  .describe("The status category's key as Jira returns it: new, indeterminate or done; null when unknown");

const epicSchema = z.object({
  found: z.boolean().describe('False when Jira has no such issue, or refused'),
  epic: z
    .object({
      key: z.string(),
      summary: z.string(),
      status: z.string(),
      statusCategory: category,
      flagged: z.boolean().describe('True when the epic is flagged'),
      links: z.array(z.string()).describe('Every link in its description'),
    })
    .nullable(),
  children: z.array(
    z.object({
      key: z.string(),
      summary: z.string(),
      status: z.string(),
      statusCategory: category,
      labels: z.array(z.string()),
    }),
  ),
  error: z.string().nullable().describe("Jira's error, word for word; null when none"),
});

const searchSchema = z.object({ epics: z.array(z.object({ key: z.string(), summary: z.string() })) });

const createSchema = z.object({
  created: z.boolean(),
  key: z.string().nullable().describe('The new epic key Jira returned; null when none was created'),
  error: z.string().nullable().describe("Jira's error, word for word; null when it was created"),
});

const onlyReads = (tool: string): boolean => READS.includes(tool);

/**
 * Planning's Jira reads and its one write through the owner's Atlassian connector, with the `planning-jira` agent, for
 * when the Jira API is not available. Reads may only read; the create may make one Epic, in the project and with the
 * summary given, and set nothing else (see SdkClaudeRunner).
 */
export class ClaudePlanningJira {
  constructor(
    private readonly deps: Pick<ClaudeSourceDeps, 'runner' | 'catalog' | 'settings'>,
    private readonly site: () => string | null,
  ) {}

  private where(): string {
    const site = this.site();
    return site ? `on the site ${site} (pass "${site}" as cloudId)` : 'on the first Jira site you can reach';
  }

  async readEpic(key: string, signal: AbortSignal): Promise<EpicFacts> {
    const agent = scout(this.deps.catalog, 'planning-jira');
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: [
          `Read the Jira epic ${key} ${this.where()}: its summary, status and status category, whether it is flagged, and every link in its description.`,
          `Then read its child tickets with JQL "parent = ${key}": each one's key, summary, status, status category and labels.`,
          'Answer with the structured output only.',
        ].join('\n'),
        model: this.deps.settings.get().models.fetch,
        allowedTools: READS,
        canUseTool: onlyReads,
        maxTurns: READ_TURNS,
        signal,
      },
      epicSchema,
    );
    if (!output.found || !output.epic) throw new Error(output.error ?? `Jira has no issue ${key}.`);
    const { epic } = output;
    return {
      key,
      summary: epic.summary,
      status: epic.status,
      category: epic.statusCategory,
      flagged: epic.flagged,
      links: keepLinks(epic.links),
      children: output.children
        .filter((child) => EPIC_KEY.test(child.key))
        .map((child) => ({
          key: child.key,
          summary: child.summary,
          status: child.status,
          category: child.statusCategory,
          labels: child.labels,
        })),
    };
  }

  async searchEpics(query: string, signal: AbortSignal): Promise<EpicMatch[]> {
    const words = jqlText(query);
    if (words === '') return [];
    const jql = `issuetype = Epic AND text ~ "${words}" ORDER BY updated DESC`;
    const agent = scout(this.deps.catalog, 'planning-jira');
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: `Find epics ${this.where()} with one search, JQL "${jql}", at most ${MATCHES} results. Report each epic's key and summary. Answer with the structured output only.`,
        model: this.deps.settings.get().models.fetch,
        allowedTools: READS,
        canUseTool: onlyReads,
        maxTurns: READ_TURNS,
        signal,
      },
      searchSchema,
    );
    return output.epics.filter((epic) => EPIC_KEY.test(epic.key)).slice(0, MATCHES);
  }

  async createEpic(input: { summary: string; projectKey: string }, signal: AbortSignal): Promise<EpicMatch> {
    const site = this.site();
    let created = false;
    const gate = (tool: string, args: Record<string, unknown>): boolean => {
      if (tool === ATLASSIAN_SITES) return true;
      if (tool !== JIRA_CREATE || created) return false;
      const keys = Object.keys(args).filter((k) => args[k] !== undefined);
      created =
        keys.every((k) => CREATE_KEYS.has(k)) &&
        args.projectKey === input.projectKey &&
        args.issueTypeName === 'Epic' &&
        args.summary === input.summary &&
        (site === null || args.cloudId === site);
      return created;
    };
    const agent = scout(this.deps.catalog, 'planning-jira');
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: [
          `Create one epic ${this.where()}: createJiraIssue with projectKey "${input.projectKey}", issueTypeName "Epic" and summary exactly as written between the lines, and nothing else.`,
          '---',
          input.summary,
          '---',
          "Then report whether it was created and the key Jira gave it, or Jira's error word for word.",
        ].join('\n'),
        model: this.deps.settings.get().models.fetch,
        allowedTools: [ATLASSIAN_SITES, JIRA_CREATE],
        canUseTool: gate,
        maxTurns: CREATE_TURNS,
        signal,
      },
      createSchema,
    );
    if (!output.created || !output.key) throw new Error(output.error ?? 'Jira did not create the epic.');
    if (!created) throw new Error('Claude said it created the epic, but no create went through.');
    const key = output.key.trim().toUpperCase();
    if (!EPIC_KEY.test(key) || !key.startsWith(`${input.projectKey}-`)) {
      throw new Error(`Claude reported ${output.key}, which is not an issue key in ${input.projectKey}.`);
    }
    return { key, summary: input.summary };
  }
}
