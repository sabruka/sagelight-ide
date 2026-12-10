import { z } from 'zod';
import { EPIC_KEY, type PrdFacts } from '@shared/planning';
import { classifyFound, googleDocId } from '@shared/planning-links';
import { runValidated, scout, type ClaudeSourceDeps } from './structured';

export const DRIVE_READ = 'mcp__claude_ai_Google_Drive__read_file_content';
export const DRIVE_METADATA = 'mcp__claude_ai_Google_Drive__get_file_metadata';
/** One read of the document, maybe its metadata, and the answer. */
const MAX_TURNS = 6;
const JIRA_PROJECT = /^[A-Z][A-Z0-9_]*$/;

const outputSchema = z.object({
  title: z.string().nullable().describe("The document's title or first heading; null when it has neither"),
  status: z
    .string()
    .nullable()
    .describe(
      'The "Document status" row, else the "Status" row, else a "Status:" line, exactly as written; null when none',
    ),
  epicKey: z.string().nullable().describe('The Jira epic key the PRD links, such as GG-1305; null when none'),
  jiraProject: z.string().nullable().describe('The Jira project key the PRD names, such as GG; null when none'),
  rfcLinks: z.array(z.string()).describe('Confluence page links the PRD presents as its RFC or technical design'),
  designLinks: z.array(z.string()).describe('Links to designs or prototypes, exactly as written'),
});

const isWebLink = (url: string): boolean => {
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol);
  } catch {
    return false;
  }
};

const distinct = (urls: readonly string[]): string[] => [...new Set(urls.map((u) => u.trim()))];

/**
 * Reads a PRD (a Google Doc) through the owner's Google Drive connector with the `prd-reader` agent: its status, the
 * epic it links, and its RFC and design links. The run may read that one file and nothing else.
 */
export class ClaudePrdReader {
  constructor(private readonly deps: Pick<ClaudeSourceDeps, 'runner' | 'catalog' | 'settings'>) {}

  async readPrd(url: string, signal: AbortSignal): Promise<PrdFacts> {
    const fileId = googleDocId(url);
    if (!fileId) throw new Error('That PRD link is not a Google Doc.');
    const agent = scout(this.deps.catalog, 'prd-reader');
    const gate = (tool: string, input: Record<string, unknown>) =>
      (tool === DRIVE_READ || tool === DRIVE_METADATA) && input.fileId === fileId;
    const output = await runValidated(
      this.deps.runner,
      {
        systemPrompt: agent.prompt,
        prompt: [
          `Read the PRD with read_file_content, fileId "${fileId}" (${url}).`,
          'Report its title, its status (the "Document status" row, else the "Status" row, else a "Status:" line), the Jira epic it links, the Jira project it names, its RFC links and its design or prototype links.',
          'Answer with the structured output only.',
        ].join('\n'),
        model: this.deps.settings.get().models.fetch,
        allowedTools: [DRIVE_READ, DRIVE_METADATA],
        canUseTool: gate,
        maxTurns: MAX_TURNS,
        signal,
      },
      outputSchema,
    );
    const epicKey = output.epicKey?.trim().toUpperCase() ?? '';
    const project = output.jiraProject?.trim().toUpperCase() ?? '';
    const validEpic = EPIC_KEY.test(epicKey) ? epicKey : null;
    return {
      title: output.title?.trim() || null,
      status: output.status?.trim() || null,
      epicKey: validEpic,
      jiraProject: JIRA_PROJECT.test(project)
        ? project
        : validEpic
          ? validEpic.slice(0, validEpic.lastIndexOf('-'))
          : null,
      rfcLinks: distinct(output.rfcLinks).filter((link) => classifyFound(link, []) === 'rfc'),
      designLinks: distinct(output.designLinks).filter((link) => isWebLink(link) && classifyFound(link, []) === null),
    };
  }
}
