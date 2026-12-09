import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SourceNeedsSetupError } from '../../domain/ports';
import { expectContractItems } from '../../domain/testing/item-source-contract';
import { ClaudeAlertSource } from './claude-alert-source';
import { deps, fakeCatalog, fakeRunner } from './testing';

const signal = new AbortController().signal;
const teams = { onCall: { channels: [], teams: ['invented-web', 'invented-api'] } };

const monitor = {
  type: 'datadog-monitor',
  id: '4242',
  siteUrl: 'https://app.datadoghq.example/',
  title: 'Invented: checkout p90 latency is high',
  summary: 'p90 above 2 s for 10 minutes.',
  team: 'invented-web',
  status: 'Alert',
  severity: 'P2',
  since: '2026-12-07T08:30:00-05:00',
};
const incident = {
  ...monitor,
  type: 'datadog-incident',
  id: '311',
  title: 'Invented: login outage',
  status: 'active',
  severity: 'SEV-2',
};
const issue = {
  ...monitor,
  type: 'sentry-issue',
  id: 'INVENTED-API-1A2',
  siteUrl: 'https://invented.sentry.example',
  title: 'Invented: TypeError in the cart',
  team: 'invented-api',
  status: 'unresolved',
  severity: 'error',
};
const answer = { alerts: [monitor, incident, issue] };

const source = (runner = fakeRunner(answer), catalog = fakeCatalog()) =>
  new ClaudeAlertSource(deps(runner, catalog, teams));

describe('ClaudeAlertSource', () => {
  it('meets the ItemSource contract', async () => {
    expectContractItems('alerts', await source().fetch(signal));
  });

  it('needs setup, without starting Claude, until the owner names a team', async () => {
    const runner = fakeRunner(answer);
    const noTeams = new ClaudeAlertSource(deps(runner, fakeCatalog(), { onCall: { channels: [], teams: [] } }));

    const failure = noTeams.fetch(signal);

    await expect(failure).rejects.toBeInstanceOf(SourceNeedsSetupError);
    await expect(failure).rejects.toThrow('Set your team in Settings → On-Call');
    expect(runner.queries).toHaveLength(0);
  });

  it('builds each alert’s id, link and metadata from its type', async () => {
    const [fromMonitor, fromIncident, fromSentry] = await source().fetch(signal);

    expect(fromMonitor).toMatchObject({
      id: 'alert:datadog-monitor:4242',
      kind: 'alert',
      url: 'https://app.datadoghq.example/monitors/4242',
      updatedAt: '2026-12-07T13:30:00.000Z',
      workspaceKey: null,
      metadata: {
        provider: 'datadog',
        alertType: 'datadog-monitor',
        alertId: '4242',
        severity: 'P2',
        team: 'invented-web',
        status: 'Alert',
      },
    });
    expect(fromIncident).toMatchObject({
      url: 'https://app.datadoghq.example/incidents/311',
      metadata: { provider: 'datadog', alertType: 'datadog-incident', severity: 'SEV-2', status: 'active' },
    });
    expect(fromSentry).toMatchObject({
      id: 'alert:sentry-issue:INVENTED-API-1A2',
      url: 'https://invented.sentry.example/issues/INVENTED-API-1A2',
      metadata: { provider: 'sentry', alertType: 'sentry-issue', team: 'invented-api' },
    });
  });

  it('asks with the alert-scout prompt and tools, the fetch model, the teams and today’s date', async () => {
    const runner = fakeRunner({ alerts: [] });

    expect(await source(runner).fetch(signal)).toEqual([]);
    expect(runner.queries[0]).toMatchObject({
      systemPrompt: 'alert-scout system prompt',
      allowedTools: ['mcp__fake__alert-scout_search'],
      model: 'fetch-model',
      prompt: expect.stringContaining("Today is 2026-12-07. The owner's teams: invented-web, invented-api."),
    });
    expect(runner.queries[0]?.prompt).toContain('assigned:#<team>');
  });

  it.each([
    ['an id that does not fit the alert type', { ...monitor, id: 'checkout-latency' }],
    ['a team the owner did not name', { ...monitor, team: 'invented-other' }],
    ['a made-up site URL', { ...monitor, siteUrl: 'app.datadoghq.example' }],
  ])('retries when the answer has %s', async (_label, invented) => {
    const runner = fakeRunner({ alerts: [invented] }, { alerts: [monitor] });

    expect(await source(runner).fetch(signal)).toHaveLength(1);
    expect(runner.queries).toHaveLength(2);
    expect(runner.queries[1]?.prompt).toContain('failed validation');
  });

  it('searches monitors without drafts: the monitor search shows no draft status, but filters on it', async () => {
    const runner = fakeRunner({ alerts: [] });

    await source(runner).fetch(signal);

    expect(runner.queries[0]?.prompt).toContain('`team:<team> status:(alert OR warn) muted:false -draft_status:draft`');
    expect(readFileSync(join(import.meta.dirname, '../../../../resources/agents/alert-scout.md'), 'utf8')).toContain(
      '-draft_status:draft',
    );
  });

  it('keeps the first 25 alerts, once each', async () => {
    const many = Array.from({ length: 30 }, (_, n) => ({ ...monitor, id: String(n + 1) }));

    const items = await source(fakeRunner({ alerts: [monitor, monitor, ...many] })).fetch(signal);

    expect(items.map((item) => item.externalId)).toEqual([
      'datadog-monitor:4242',
      ...many.slice(0, 24).map((alert) => `datadog-monitor:${alert.id}`),
    ]);
  });

  it('needs setup when alert-scout lists no tools', async () => {
    const empty = source(fakeRunner(answer), fakeCatalog({ 'alert-scout': [] }));

    await expect(empty.fetch(signal)).rejects.toBeInstanceOf(SourceNeedsSetupError);
  });
});

describe('ClaudeAlertSource.fetchOne', () => {
  const seeded = async () => {
    const [item] = await new ClaudeAlertSource(deps(fakeRunner({ alerts: [monitor] }), fakeCatalog(), teams)).fetch(
      signal,
    );
    return item!;
  };
  const one = {
    active: true,
    title: 'Invented: checkout p90 latency is high',
    summary: 'p90 above 3 s now.',
    status: 'Warn',
    severity: 'P3',
    since: '2026-12-07T09:00:00-05:00',
  };

  it('reads that one alert again, keeping its id, link and team', async () => {
    const before = await seeded();
    const runner = fakeRunner(one);
    const item = await new ClaudeAlertSource(deps(runner, fakeCatalog(), teams)).fetchOne(before, signal);

    expect(item).toMatchObject({
      id: before.id,
      url: before.url,
      summary: 'p90 above 3 s now.',
      metadata: { status: 'Warn', severity: 'P3', team: 'invented-web', alertId: '4242' },
    });
    expect(runner.queries[0]?.prompt).toContain('Datadog monitor 4242');
  });

  it('is null once it recovered or resolved', async () => {
    const source = new ClaudeAlertSource(deps(fakeRunner({ ...one, active: false }), fakeCatalog(), teams));
    expect(await source.fetchOne(await seeded(), signal)).toBeNull();
  });
});
