// Parses Claude Code sub-agent files (YAML front matter, then the system prompt).
// Pure, so the renderer can validate as the owner types and main can load the same way.

import { parse } from 'yaml';
import type { AgentDefinition, AgentFile } from './domain';

const FILE_NAME = /^[a-z0-9][a-z0-9-]*\.md$/;

/** True for names like `jira-scout.md`. No separators or dots, so a valid name cannot leave its folder. */
export function isAgentFileName(fileName: string): boolean {
  return FILE_NAME.test(fileName);
}

/** `path` defaults to the file name; main passes the absolute path. */
export function parseAgentFile(fileName: string, content: string, path: string = fileName): AgentFile {
  const result = parseDefinition(content);
  return typeof result === 'string'
    ? { valid: false, fileName, path, content, error: result }
    : { valid: true, fileName, path, content, definition: result };
}

/** The definition, or the error to show the owner. */
function parseDefinition(content: string): AgentDefinition | string {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0]?.trimEnd() !== '---') return 'missing front matter: the file must start with a --- line';
  const close = lines.findIndex((line, index) => index > 0 && line.trimEnd() === '---');
  if (close === -1) return 'front matter is not closed: add a --- line after it';

  let fields: unknown;
  try {
    fields = parse(lines.slice(1, close).join('\n'));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return `front matter is not valid YAML: ${message.split('\n')[0]}`;
  }
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) {
    return 'front matter must be key: value lines';
  }
  const { name, description, tools, model } = fields as Record<string, unknown>;

  if (!isText(name)) return 'name is required';
  if (!isText(description)) return 'description is required';
  if (model !== undefined && model !== null && !isText(model)) return 'model must be text';
  const toolList = parseTools(tools);
  if (toolList === null) return 'tools must be a comma-separated string or a list of names';

  return {
    name: name.trim(),
    description: description.trim(),
    tools: toolList,
    model: isText(model) ? model.trim() : null,
    prompt: lines
      .slice(close + 1)
      .join('\n')
      .trim(),
  };
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function parseTools(tools: unknown): string[] | null {
  if (tools === undefined || tools === null) return [];
  const names = typeof tools === 'string' ? tools.split(',') : tools;
  if (!Array.isArray(names) || !names.every((tool) => typeof tool === 'string')) return null;
  return names.map((tool) => tool.trim()).filter((tool) => tool !== '');
}
