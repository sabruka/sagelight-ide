import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isAgentFileName, parseAgentFile } from '@shared/agent-file';
import { CORE_AGENTS, type AgentDefinition, type AgentFile, type CoreAgentName } from '@shared/domain';
import type { AgentCatalog } from '../../domain/ports';

/**
 * The agent files shipped with the app (`resources/agents` in the repo). Read on every call, so an edit to a file
 * applies to the next run that uses it.
 */
export class FsAgentCatalog implements AgentCatalog {
  constructor(private readonly dir: string) {}

  list(): readonly AgentFile[] {
    return readdirSync(this.dir)
      .filter(isAgentFileName)
      .sort()
      .map((fileName) => {
        const path = join(this.dir, fileName);
        return parseAgentFile(fileName, readFileSync(path, 'utf8'), path);
      });
  }

  core(name: CoreAgentName): AgentDefinition {
    const fileName = `${name}.md`;
    const path = join(this.dir, fileName);
    const file = parseAgentFile(fileName, readFileSync(path, 'utf8'), path);
    if (!file.valid) throw new Error(`agent file ${path} is invalid: ${file.error}`);
    return file.definition;
  }

  extras(): readonly AgentDefinition[] {
    const core: readonly string[] = CORE_AGENTS;
    return this.list().flatMap((file) => (file.valid && !core.includes(file.definition.name) ? [file.definition] : []));
  }
}
