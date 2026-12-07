// Fakes for the Claude sources' tests. The answers they return are invented.

import type { SettingsPatch } from '@shared/domain';
import type { AgentCatalog, ClaudeRunner, StructuredQuery } from '../../domain/ports';
import { InMemorySettingsStore } from '../settings/in-memory-settings-store';
import type { ClaudeSourceDeps } from './structured';

export type FakeRunner = ClaudeRunner & { queries: StructuredQuery[] };

/** Answers each query with the next scripted answer, recording what it was asked. */
export function fakeRunner(...answers: unknown[]): FakeRunner {
  const queries: StructuredQuery[] = [];
  return {
    queries,
    async runStructured(query) {
      queries.push(query);
      if (answers.length === 0) throw new Error('the fake runner has no more answers');
      return answers.shift();
    },
  };
}

export function fakeCatalog(tools: Record<string, string[]> = {}): AgentCatalog {
  return {
    list: () => [],
    core: (name) => ({
      name,
      description: `${name} description`,
      tools: tools[name] ?? (name === 'prioritizer' ? [] : [`mcp__fake__${name}_search`]),
      model: null,
      prompt: `${name} system prompt`,
    }),
    extras: () => [],
    onChanged: () => () => {},
  };
}

export const NOW = new Date(2026, 11, 7, 10, 0);

export const deps = (
  runner: ClaudeRunner,
  catalog = fakeCatalog(),
  settings: SettingsPatch = {},
): ClaudeSourceDeps => ({
  runner,
  catalog,
  settings: new InMemorySettingsStore({ models: { fetch: 'fetch-model', rank: 'rank-model' }, ...settings }),
  clock: { now: () => NOW },
});
