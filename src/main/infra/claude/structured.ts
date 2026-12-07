import { z } from 'zod';
import type { AgentDefinition, CoreAgentName } from '@shared/domain';
import {
  SourceNeedsSetupError,
  type AgentCatalog,
  type ClaudeRunner,
  type Clock,
  type SettingsStore,
  type StructuredQuery,
} from '../../domain/ports';

export interface ClaudeSourceDeps {
  runner: ClaudeRunner;
  catalog: AgentCatalog;
  settings: SettingsStore;
  clock: Clock;
}

/** The JSON Schema Claude must answer with, derived from the zod schema that validates the answer. */
export function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _draft, ...jsonSchema } = z.toJSONSchema(schema) as Record<string, unknown>;
  return jsonSchema;
}

export class InvalidAgentOutputError extends Error {
  override readonly name = 'InvalidAgentOutputError';
}

const MAX_ERROR_CHARS = 500;

/**
 * Runs the query and validates the answer. On a validation failure it asks once more, quoting the error and the
 * previous answer (so the model can fix it without redoing its tool calls), then gives up.
 */
export async function runValidated<T>(
  runner: ClaudeRunner,
  query: Omit<StructuredQuery, 'schema'>,
  schema: z.ZodType<T>,
): Promise<T> {
  const withSchema = { ...query, schema: jsonSchemaOf(schema) };
  const first = await runner.runStructured(withSchema);
  const parsed = schema.safeParse(first);
  if (parsed.success) return parsed.data;

  const retry = [
    query.prompt,
    `Your previous answer failed validation:\n${z.prettifyError(parsed.error)}`,
    `Previous answer:\n${JSON.stringify(first)}`,
    'Return the corrected answer.',
  ].join('\n\n');
  const second = schema.safeParse(await runner.runStructured({ ...withSchema, prompt: retry }));
  if (second.success) return second.data;
  const detail = z.prettifyError(second.error).slice(0, MAX_ERROR_CHARS);
  throw new InvalidAgentOutputError(`Claude's answer failed validation twice: ${detail}`);
}

/** A scout's definition; a scout that lists no tools cannot reach its system, which only the owner can fix. */
export function scout(catalog: AgentCatalog, name: CoreAgentName): AgentDefinition {
  const agent = catalog.core(name);
  if (agent.tools.length === 0) {
    throw new SourceNeedsSetupError(`${name}.md lists no tools. Add the read-only MCP tools it may use.`);
  }
  return agent;
}

/** `YYYY-MM-DD` in local time: the date the owner thinks of as today. */
export function localDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
