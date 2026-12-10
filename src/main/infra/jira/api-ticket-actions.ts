import type { SprintPerson } from '@shared/domain';
import {
  IDE_STATUS_LABEL,
  matchStatus,
  STEP_LABEL,
  statusRank,
  type FlowStep,
  type IdeStatus,
  type MoveTarget,
  type StatusTranslations,
} from '@shared/statuses';
import type { TicketActions } from '../../domain/ports';
import type { Ticket } from '../../domain/tickets';
import { sprintBoardJql } from '../claude/claude-sprint-people';
import { WONT_DO } from '../claude/claude-ticket-closer';
import { JiraRejected, JiraUnavailable, type JiraApi, type JiraTransition } from './jira-api';
import type { JiraFallbacks } from './jira-fallbacks';

export interface ApiTicketActionsDeps {
  api: JiraApi;
  /**
   * Today's Claude path: tickets the API does not handle, and reads before the first write that find Jira unavailable.
   * Flow steps have none.
   */
  fallback: Omit<TicketActions, 'stepTicket'>;
  fallbacks: JiraFallbacks;
  translations: () => StatusTranslations;
}

/** What `beforeWrite` returns when Jira is unavailable and the caller should hand the whole action to Claude. */
const UNAVAILABLE = Symbol('unavailable');

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The statuses the transitions lead to, each once, for a refusal that says where the ticket can go. */
const destinations = (transitions: readonly JiraTransition[]): string =>
  [...new Set(transitions.map((t) => t.to.name))].join(', ');

/** The transition to `to` with the best-ranked name, or a refusal saying where the ticket can go instead. */
function transitionTo(
  key: string,
  to: IdeStatus,
  label: string,
  transitions: readonly JiraTransition[],
  translations: StatusTranslations,
): JiraTransition {
  // Jira's order is arbitrary, and Done's translations include Cancelled: take the best-ranked name, not the first.
  const chosen = transitions
    .filter((t) => matchStatus(t.to.name, translations) === to)
    .reduce<JiraTransition | undefined>(
      (best, t) =>
        best && statusRank(best.to.name, to, translations) <= statusRank(t.to.name, to, translations) ? best : t,
      undefined,
    );
  if (chosen) return chosen;
  const where =
    transitions.length > 0 ? `It can move to: ${destinations(transitions)}.` : 'Jira offers no transitions.';
  throw new JiraRejected(`${key} cannot move to ${label} from here. ${where}`, null);
}

const isPerson = (value: unknown): value is SprintPerson =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { accountId?: unknown }).accountId === 'string' &&
  typeof (value as { displayName?: unknown }).displayName === 'string';

/**
 * Ticket writes through Jira's REST API, with the Claude implementation as the fallback. Only a read before the first
 * write falls back, and only when Jira is unavailable; once anything is written, a failure is reported, never retried
 * through Claude, so nothing happens twice. Jira's refusals and the caller's abort are rethrown.
 */
export class ApiTicketActions implements TicketActions {
  constructor(private readonly deps: ApiTicketActionsDeps) {}

  async moveTicket(ticket: Ticket, to: MoveTarget, signal: AbortSignal, assignee?: SprintPerson | null): Promise<void> {
    const { api, fallback } = this.deps;
    if (!this.handles(ticket)) return fallback.moveTicket(ticket, to, signal, assignee);
    const transitions = await this.beforeWrite(() => api.transitions(ticket.key, signal), signal);
    if (transitions === UNAVAILABLE) return fallback.moveTicket(ticket, to, signal, assignee);
    const label = IDE_STATUS_LABEL[to];
    const chosen = transitionTo(ticket.key, to, label, transitions, this.deps.translations());
    await api.transition(ticket.key, chosen.id, signal);
    if (assignee !== undefined) {
      try {
        await api.assign(ticket.key, assignee?.accountId ?? null, signal);
      } catch (error) {
        const what = assignee ? `assign it to ${assignee.displayName}` : 'unassign it';
        throw new Error(`Moved ${ticket.key} to ${label}, but could not ${what}: ${messageOf(error)}`, {
          cause: error,
        });
      }
    }
    this.deps.fallbacks.succeeded();
  }

  /**
   * A step along the flow through the API alone: a ticket the API does not handle is refused, and Jira unavailable is
   * reported, never handed to Claude.
   */
  async stepTicket(ticket: Ticket, to: FlowStep, signal: AbortSignal): Promise<void> {
    const label = STEP_LABEL[to];
    if (!this.handles(ticket)) {
      throw new Error(`Moving ${ticket.key} to ${label} requires Jira API setup (Settings → Jira).`);
    }
    const { api } = this.deps;
    const transitions = await api.transitions(ticket.key, signal);
    const chosen = transitionTo(ticket.key, to, label, transitions, this.deps.translations());
    await api.transition(ticket.key, chosen.id, signal);
    this.deps.fallbacks.succeeded();
  }

  /**
   * The ticket's transitions are read first, only to learn whether Jira answers: `myself` is cached, so it would not
   * reach Jira on every call. Jira unavailable there hands the assignment to Claude; the assignment is the first write,
   * so any failure of it is rethrown.
   */
  async assignTicket(ticket: Ticket, assignee: SprintPerson | null, signal: AbortSignal): Promise<void> {
    const { api, fallback } = this.deps;
    if (!this.handles(ticket)) return fallback.assignTicket(ticket, assignee, signal);
    const answered = await this.beforeWrite(() => api.transitions(ticket.key, signal), signal);
    if (answered === UNAVAILABLE) return fallback.assignTicket(ticket, assignee, signal);
    await api.assign(ticket.key, assignee?.accountId ?? null, signal);
    this.deps.fallbacks.succeeded();
  }

  async closeWontDo(ticket: Ticket, comment: string, signal: AbortSignal): Promise<void> {
    const { api, fallback } = this.deps;
    if (!this.handles(ticket)) return fallback.closeWontDo(ticket, comment, signal);
    const transitions = await this.beforeWrite(() => api.transitions(ticket.key, signal), signal);
    if (transitions === UNAVAILABLE) return fallback.closeWontDo(ticket, comment, signal);
    const translations = this.deps.translations();
    const toStatus = transitions.find(
      (t) => t.to.name === WONT_DO || matchStatus(t.to.name, translations) === 'wont-do',
    );
    const toDone = transitions.find((t) => t.to.category === 'done' && t.resolutions.includes(WONT_DO));
    if (!toStatus && !toDone) {
      const where =
        transitions.length > 0 ? `it can move to ${destinations(transitions)}` : 'Jira offers no transitions';
      throw new JiraRejected(`${ticket.key} has no way to ${WONT_DO}: ${where}.`, null);
    }
    await api.comment(ticket.key, comment, signal);
    try {
      if (toStatus) await api.transition(ticket.key, toStatus.id, signal);
      else if (toDone) await api.transition(ticket.key, toDone.id, signal, WONT_DO);
    } catch (error) {
      throw new Error(`Commented on ${ticket.key}, but could not move it to ${WONT_DO}: ${messageOf(error)}`, {
        cause: error,
      });
    }
    this.deps.fallbacks.succeeded();
  }

  async sprintPeople(ticket: Ticket, sprint: string | null, signal: AbortSignal): Promise<SprintPerson[]> {
    const { api, fallback } = this.deps;
    if (!this.handles(ticket)) return fallback.sprintPeople(ticket, sprint, signal);
    const issues = await this.beforeWrite(
      () => api.search(sprintBoardJql(ticket, sprint), ['assignee'], signal),
      signal,
    );
    if (issues === UNAVAILABLE) return fallback.sprintPeople(ticket, sprint, signal);
    const byId = new Map<string, SprintPerson>();
    for (const { fields } of issues) {
      const { assignee } = fields;
      if (isPerson(assignee))
        byId.set(assignee.accountId, { accountId: assignee.accountId, displayName: assignee.displayName });
    }
    this.deps.fallbacks.succeeded();
    return [...byId.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
  }

  private handles(ticket: Ticket): boolean {
    return this.deps.api.configured() && this.deps.api.handles(`https://${ticket.site}`);
  }

  /**
   * A call made before anything is written: Jira unavailable is recorded and answers UNAVAILABLE, so the caller hands
   * the whole action to Claude. The caller's abort and Jira's refusal are rethrown.
   */
  private async beforeWrite<T>(read: () => Promise<T>, signal: AbortSignal): Promise<T | typeof UNAVAILABLE> {
    try {
      return await read();
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      if (!(error instanceof JiraUnavailable)) throw error;
      this.deps.fallbacks.record(error.message);
      return UNAVAILABLE;
    }
  }
}
