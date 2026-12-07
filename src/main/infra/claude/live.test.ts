// Live check against the owner's real Claude Code login and claude.ai connectors. Costs about $1, so it only runs
// with SAGELIGHT_LIVE=1:  SAGELIGHT_LIVE=1 npx vitest run src/main/infra/claude/live.test.ts
// It prints counts, timings and cost, never item text, straight to stdout: Vitest hides console output of passing tests.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { AgentDefinition, CoreAgentName, InboxItem } from '@shared/domain';
import type { AgentCatalog } from '../../domain/ports';
import { expectContractItems } from '../../domain/testing/item-source-contract';
import { GhSource } from '../github/gh-source';
import { InMemorySettingsStore } from '../settings/in-memory-settings-store';
import { ClaudeJiraSource } from './claude-jira-source';
import { ClaudePrioritizer } from './claude-prioritizer';
import { ClaudeSlackSource } from './claude-slack-source';
import { SdkClaudeRunner, type RunUsage } from './sdk-claude-runner';

const AGENTS_DIR = join(import.meta.dirname, '..', '..', '..', '..', 'resources', 'agents');

/** Just enough of the agent-file format to load the bundled defaults. */
function bundledAgent(name: CoreAgentName): AgentDefinition {
  const text = readFileSync(join(AGENTS_DIR, `${name}.md`), 'utf8');
  const [, frontMatter = '', prompt = ''] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text) ?? [];
  const meta = parse(frontMatter) as { name: string; description: string; tools?: string | string[]; model?: string };
  const tools = typeof meta.tools === 'string' ? meta.tools.split(',') : (meta.tools ?? []);
  return {
    name: meta.name,
    description: meta.description,
    tools: tools.map((tool) => tool.trim()).filter(Boolean),
    model: meta.model ?? null,
    prompt: prompt.trim(),
  };
}

const print = (line: string) => process.stdout.write(`[live] ${line}\n`);

const catalog: AgentCatalog = { list: () => [], core: bundledAgent, extras: () => [], onChanged: () => () => {} };

describe.skipIf(process.env.SAGELIGHT_LIVE !== '1')('live Claude run', () => {
  const usage: RunUsage[] = [];
  const runner = new SdkClaudeRunner({ settings: { getApiKey: () => null }, onUsage: (u) => usage.push(u) });
  const deps = { runner, catalog, settings: new InMemorySettingsStore(), clock: { now: () => new Date() } };
  const signal = new AbortController().signal;
  const found: InboxItem[] = [];

  function report(label: string, items: readonly InboxItem[], runs: readonly RunUsage[]): void {
    const cost = runs.reduce((sum, u) => sum + u.costUsd, 0);
    const ms = runs.reduce((sum, u) => sum + u.durationMs, 0);
    const denied = runs.flatMap((u) => u.deniedTools);
    print(
      `${label}: ${items.length} items, ${runs.length} run(s), ${(ms / 1000).toFixed(1)} s, $${cost.toFixed(2)}, ` +
        `turns ${runs.map((u) => u.turns).join('+')}, denied ${denied.length ? denied.join(', ') : 'none'}`,
    );
  }

  it('Jira scout', { timeout: 300_000 }, async () => {
    const before = usage.length;
    const items = await new ClaudeJiraSource(deps).fetch(signal);
    report('jira', items, usage.slice(before));
    const ready = items.filter((i) => i.metadata.assignment === 'unassigned').length;
    print(`jira: ${items.length - ready} assigned, ${ready} ready to pick up`);
    expectContractItems('jira', items);
    found.push(...items);
  });

  it('Slack scout', { timeout: 300_000 }, async () => {
    const before = usage.length;
    const items = await new ClaudeSlackSource(deps).fetch(signal);
    report('slack', items, usage.slice(before));
    print(`slack: ${items.filter((i) => i.metadata.isDm === true).length} DMs`);
    expectContractItems('slack', items);
    found.push(...items);
  });

  it('Claude prioritizer over Jira, Slack and GitHub', { timeout: 300_000 }, async () => {
    const github = await new GhSource().fetch(signal);
    const items = [...found, ...github];
    const before = usage.length;
    const result = await new ClaudePrioritizer(deps).rank(items, [], signal);
    report(`prioritizer (${github.length} from GitHub)`, items, usage.slice(before));
    const ranks = [...result.rankings.values()];
    const unranked = ranks.filter((r) => r.rationale === 'unranked').length;
    print(`prioritizer: ${ranks.length} ranked, ${unranked} left out by the model`);
    expect(ranks.map((r) => r.rank).sort((a, b) => a - b)).toEqual(items.map((_, i) => i + 1));
    expect(unranked).toBe(0);
  });
});
