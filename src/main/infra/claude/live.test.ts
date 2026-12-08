// Live check against the owner's real Claude Code login, claude.ai connectors and Datadog and Sentry MCP servers.
// Uses $2 or more of Claude at API prices (plan usage without an API key); the Slack scout alone took $1.38 with #gg-devs
// as a review channel. So it only runs with SAGELIGHT_LIVE=1:  SAGELIGHT_LIVE=1 npx vitest run src/main/infra/claude/live.test.ts
// The alert scout also needs the owner's teams: SAGELIGHT_LIVE_TEAMS=team-a,team-b. Pick one scout with -t "Alert scout".
// SAGELIGHT_LIVE_SLACK_LINK=<a message permalink> makes the Slack scout report whether that message, or its thread, came
// back as Support.
// It prints counts, timings and cost, never item text, straight to stdout: Vitest hides console output of passing tests.

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { IntakeItem } from '@shared/domain';
import { ALERT_TYPES } from '../../domain/metadata';
import type { AgentCatalog } from '../../domain/ports';
import { expectContractItems } from '../../domain/testing/item-source-contract';
import { FsAgentCatalog } from '../agents/fs-agent-catalog';
import { GhSource } from '../github/gh-source';
import { DEFAULT_SETTINGS } from '../settings/defaults';
import { InMemorySettingsStore } from '../settings/in-memory-settings-store';
import { ClaudeAlertSource } from './claude-alert-source';
import { ClaudeJiraSource } from './claude-jira-source';
import { ClaudePrioritizer } from './claude-prioritizer';
import { GhReviewLookup } from '../github/gh-review-lookup';
import { ClaudeSlackSource } from './claude-slack-source';
import { ClaudeReviewRequestScan } from './claude-review-requests';
import { SdkClaudeRunner, type RunUsage } from './sdk-claude-runner';

const AGENTS_DIR = join(import.meta.dirname, '..', '..', '..', '..', 'resources', 'agents');

const print = (line: string) => process.stdout.write(`[live] ${line}\n`);

/** The message SAGELIGHT_LIVE_SLACK_LINK points at: `…/archives/<channel>/p<ts without the dot>[?thread_ts=<ts>…]`. */
const linked = (() => {
  const match = /\/archives\/([A-Z0-9]+)\/p(\d{10})(\d{6})(?:\?thread_ts=(\d{10}\.\d{6}))?/.exec(
    process.env.SAGELIGHT_LIVE_SLACK_LINK ?? '',
  );
  if (!match) return null;
  const [, channel = '', seconds = '', micros = '', threadTs] = match;
  return { channel, ts: `${seconds}.${micros}`, threadTs: threadTs ?? `${seconds}.${micros}` };
})();

/** The linked message, its thread's parent, or another reply in its thread. */
const inLinkedThread = (item: IntakeItem, link: NonNullable<typeof linked>) =>
  [`${link.channel}/${link.ts}`, `${link.channel}/${link.threadTs}`].includes(item.externalId) ||
  item.url.endsWith(`?thread_ts=${link.threadTs}&cid=${link.channel}`);

const catalog: AgentCatalog = new FsAgentCatalog(AGENTS_DIR);

describe.skipIf(process.env.SAGELIGHT_LIVE !== '1')('live Claude run', () => {
  const usage: RunUsage[] = [];
  const runner = new SdkClaudeRunner({ settings: { getApiKey: () => null }, onUsage: (u) => usage.push(u) });
  const teams = (process.env.SAGELIGHT_LIVE_TEAMS ?? '')
    .split(',')
    .map((team) => team.trim())
    .filter(Boolean);
  const settings = new InMemorySettingsStore({ onCall: { ...DEFAULT_SETTINGS.onCall, teams } });
  const deps = { runner, catalog, settings, clock: { now: () => new Date() } };
  const signal = new AbortController().signal;
  const found: IntakeItem[] = [];

  function report(label: string, items: readonly IntakeItem[], runs: readonly RunUsage[]): void {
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
    const sprint = items.filter((i) => i.metadata.assignment === 'assigned' && i.metadata.sprint !== null).length;
    print(`jira: ${items.length - ready} assigned (${sprint} in the open sprint), ${ready} ready to pick up`);
    expectContractItems('jira', items);
    found.push(...items);
  });

  it('Slack scout', { timeout: 300_000 }, async () => {
    const before = usage.length;
    const items = await new ClaudeSlackSource(deps, new GhReviewLookup(() => [])).fetch(signal);
    report('slack', items, usage.slice(before));
    const count = (key: string) => items.filter((i) => i.metadata[key] === true).length;
    print(`slack: ${count('isDm')} DMs, ${count('onCall')} on-call in #${settings.get().onCall.channels.join(', #')}`);
    print(
      `slack: ${count('reviewRequest')} review requests, watching ${settings.get().reviewChannel || 'no review channel'}`,
    );
    if (linked !== null) {
      const inThread = items.filter((item) => inLinkedThread(item, linked));
      const support = inThread.filter((item) => item.metadata.reviewRequest === true).length;
      print(
        `slack: thread ${linked.channel}/${linked.threadTs}: ${inThread.length} items back, ${support} of them Support`,
      );
    }
    expectContractItems('slack', items);
    found.push(...items);
  });

  it('Review-request scout over the PRs GitHub has for the owner', { timeout: 300_000 }, async () => {
    const prUrls = (await new GhSource().fetch(signal))
      .filter((item) => item.kind === 'github-pr')
      .map((item) => item.url);
    const before = usage.length;
    const recorded: Array<{ url: string; at: string }> = [];
    const log = { record: (requests: readonly { url: string; at: string }[]) => recorded.push(...requests) };
    await new ClaudeReviewRequestScan(deps, { record: (requests) => void log.record(requests) }).run(signal, prUrls);
    const runs = usage.slice(before);
    const cost = runs.reduce((sum, u) => sum + u.costUsd, 0);
    const turns = runs.map((u) => `${u.turns} turns`).join(', ');
    print(
      `review requests in #${settings.get().reviewChannel} for ${prUrls.length} PRs: ${recorded.length}, ${turns}, $${cost.toFixed(2)}`,
    );
    for (const { url, at } of recorded) print(`  ${url.replace('https://github.com/', '')} at ${at}`);
  });

  it.skipIf(teams.length === 0)('Alert scout', { timeout: 300_000 }, async () => {
    const before = usage.length;
    const items = await new ClaudeAlertSource(deps).fetch(signal);
    report('alerts', items, usage.slice(before));
    const counts = ALERT_TYPES.map((type) => `${type} ${items.filter((i) => i.metadata.alertType === type).length}`);
    print(`alerts for ${teams.join(', ')}: ${counts.join(', ')}`);
    expectContractItems('alerts', items);
    found.push(...items);
  });

  it('Claude prioritizer over Jira, Slack, alerts and GitHub', { timeout: 300_000 }, async () => {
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
