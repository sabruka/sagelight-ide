import type { EpicFacts, EpicMatch, PrdFacts, RfcFacts } from '@shared/planning';
import type { PlanningSources } from '../../domain/ports';
import { JiraUnavailable } from '../jira/jira-api';
import type { JiraFallbacks } from '../jira/jira-fallbacks';
import type { ApiPlanningReader } from './api-planning-reader';

/** What Planning asks of Jira, by the API or by Claude. */
export interface PlanningJira {
  readEpic(key: string, signal: AbortSignal): Promise<EpicFacts>;
  searchEpics(text: string, signal: AbortSignal): Promise<EpicMatch[]>;
  createEpic(input: { summary: string; projectKey: string }, signal: AbortSignal): Promise<EpicMatch>;
}

export interface RoutedPlanningSourcesDeps {
  api: Pick<ApiPlanningReader, 'available' | 'readRfc'> &
    PlanningJira & {
      /** A fresh read of the project, to learn whether Jira answers before the write. */
      probeProject(projectKey: string, signal: AbortSignal): Promise<void>;
    };
  /** Claude through the owner's Atlassian connector, when the API is not configured or not answering. */
  claude: PlanningJira;
  prd: { readPrd(url: string, signal: AbortSignal): Promise<PrdFacts> };
  fallbacks: Pick<JiraFallbacks, 'record' | 'succeeded'>;
}

/**
 * Planning's sources: Jira through its API with Claude standing in when the API is unavailable (never when Jira refuses:
 * its words are shown); the RFC through Confluence's API only; the PRD through Claude and Google Drive only.
 */
export class RoutedPlanningSources implements PlanningSources {
  constructor(private readonly deps: RoutedPlanningSourcesDeps) {}

  readPrd(url: string, signal: AbortSignal): Promise<PrdFacts> {
    return this.deps.prd.readPrd(url, signal);
  }

  readRfc(url: string, signal: AbortSignal): Promise<RfcFacts> {
    return this.deps.api.readRfc(url, signal);
  }

  readEpic(key: string, signal: AbortSignal): Promise<EpicFacts> {
    return this.read((jira) => jira.readEpic(key, signal));
  }

  searchEpics(text: string, signal: AbortSignal): Promise<EpicMatch[]> {
    return this.read((jira) => jira.searchEpics(text, signal));
  }

  /**
   * One write, so it never happens twice: a read of the project first tells whether the API answers (Claude creates it
   * when it does not); once the API is asked to create, any failure is reported, never retried through Claude.
   */
  async createEpic(input: { summary: string; projectKey: string }, signal: AbortSignal): Promise<EpicMatch> {
    const { api, claude, fallbacks } = this.deps;
    if (!api.available()) return claude.createEpic(input, signal);
    try {
      await api.probeProject(input.projectKey, signal);
    } catch (error) {
      if (!(error instanceof JiraUnavailable)) throw error;
      fallbacks.record(error.message);
      return claude.createEpic(input, signal);
    }
    const created = await api.createEpic(input, signal);
    fallbacks.succeeded();
    return created;
  }

  private async read<T>(call: (jira: PlanningJira) => Promise<T>): Promise<T> {
    const { api, claude, fallbacks } = this.deps;
    if (!api.available()) return call(claude);
    try {
      const value = await call(api);
      fallbacks.succeeded();
      return value;
    } catch (error) {
      if (!(error instanceof JiraUnavailable)) throw error;
      fallbacks.record(error.message);
      return call(claude);
    }
  }
}
