import { describe, expect, it } from 'vitest';
import type { EpicFacts } from '@shared/planning';
import { JiraRejected, JiraUnavailable } from '../jira/jira-api';
import { RoutedPlanningSources, type PlanningJira, type RoutedPlanningSourcesDeps } from './planning-sources';

const signal = new AbortController().signal;
const epic = (key: string, summary: string): EpicFacts => ({
  key,
  summary,
  status: 'To Do',
  category: 'new',
  flagged: false,
  links: [],
  children: [],
});

function jiraFake(name: string, calls: string[], fail?: Error): PlanningJira {
  const run = <T>(what: string, value: T): Promise<T> => {
    calls.push(`${name} ${what}`);
    return fail ? Promise.reject(fail) : Promise.resolve(value);
  };
  return {
    readEpic: (key) => run(`read ${key}`, epic(key, name)),
    searchEpics: (text) => run(`search ${text}`, [{ key: 'GG-9', summary: name }]),
    createEpic: (input) => run(`create ${input.projectKey}`, { key: `${input.projectKey}-1`, summary: name }),
  };
}

function sources(opts: { available?: boolean; apiFails?: Error; probeFails?: Error } = {}) {
  const calls: string[] = [];
  const recorded: string[] = [];
  const api: RoutedPlanningSourcesDeps['api'] = {
    ...jiraFake('api', calls, opts.apiFails),
    available: () => opts.available ?? true,
    readRfc: async () => ({ title: 'RFC', status: null, links: [] }),
    probeProject: async (key) => {
      calls.push(`api probe ${key}`);
      if (opts.probeFails) throw opts.probeFails;
    },
  };
  const routed = new RoutedPlanningSources({
    api,
    claude: jiraFake('claude', calls),
    prd: { readPrd: async () => Promise.reject(new Error('unused')) },
    fallbacks: { record: (reason) => void recorded.push(reason), succeeded: () => void recorded.push('ok') },
  });
  return { routed, calls, recorded };
}

describe('RoutedPlanningSources', () => {
  it('reads through the API when it answers', async () => {
    const { routed, calls, recorded } = sources();
    await expect(routed.readEpic('GG-1', signal)).resolves.toMatchObject({ summary: 'api' });
    expect(calls).toEqual(['api read GG-1']);
    expect(recorded).toEqual(['ok']);
  });

  it('asks Claude when the API is not configured, or is unavailable', async () => {
    const off = sources({ available: false });
    await expect(off.routed.searchEpics('Checkout', signal)).resolves.toEqual([{ key: 'GG-9', summary: 'claude' }]);
    expect(off.calls).toEqual(['claude search Checkout']);

    const down = sources({ apiFails: new JiraUnavailable('Jira answered 503', 503) });
    await expect(down.routed.readEpic('GG-1', signal)).resolves.toMatchObject({ summary: 'claude' });
    expect(down.calls).toEqual(['api read GG-1', 'claude read GG-1']);
    expect(down.recorded).toEqual(['Jira answered 503']);
  });

  it("shows Jira's refusal and never falls back on it", async () => {
    const { routed, calls } = sources({ apiFails: new JiraRejected('Issue does not exist', 404) });
    await expect(routed.readEpic('GG-404', signal)).rejects.toThrow('Issue does not exist');
    expect(calls).toEqual(['api read GG-404']);
  });

  it('creates through the API after a probe, through Claude when the probe finds Jira unavailable', async () => {
    const ok = sources();
    await expect(ok.routed.createEpic({ summary: 'S', projectKey: 'GG' }, signal)).resolves.toMatchObject({
      summary: 'api',
    });
    expect(ok.calls).toEqual(['api probe GG', 'api create GG']);

    const down = sources({ probeFails: new JiraUnavailable('Jira answered 401', 401) });
    await expect(down.routed.createEpic({ summary: 'S', projectKey: 'GG' }, signal)).resolves.toMatchObject({
      summary: 'claude',
    });
    expect(down.calls).toEqual(['api probe GG', 'claude create GG']);

    const refused = sources({
      probeFails: new JiraRejected("The value 'ZZ' does not exist for the field 'project'.", 400),
    });
    await expect(refused.routed.createEpic({ summary: 'S', projectKey: 'ZZ' }, signal)).rejects.toThrow(/ZZ/);
    expect(refused.calls).toEqual(['api probe ZZ']);
  });

  it('never retries a failed API create through Claude', async () => {
    const { routed, calls } = sources({ apiFails: new JiraUnavailable('timed out') });
    await expect(routed.createEpic({ summary: 'S', projectKey: 'GG' }, signal)).rejects.toThrow('timed out');
    expect(calls).toEqual(['api probe GG', 'api create GG']);
  });
});
