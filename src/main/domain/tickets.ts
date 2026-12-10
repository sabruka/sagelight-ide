// Which Jira tickets the owner may close from Intake. Checked before Claude is asked, so a refused one never reaches it.

import type { IntakeItem } from '@shared/domain';
import {
  flowNeighbours,
  IDE_STATUS_LABEL,
  IDE_STATUSES,
  matchStatus,
  NEXT_STATUS,
  STEP_LABEL,
  type FlowStep,
  type MoveTarget,
  type StatusTranslations,
} from '@shared/statuses';
import { JIRA_KEY } from './metadata';

/** What TicketActions needs to find a ticket: its key, its site's host, and its title for messages. */
export interface Ticket {
  key: string;
  site: string;
  title: string;
}

/**
 * Move Ticket to In Review, In QA or Done: the ticket, or an error when it is not a plain Jira ticket in the status
 * that moves there (In Progress to In Review, In Review to In QA, In QA to Done), read with the owner's translations.
 */
export function movableTicket(item: IntakeItem, to: MoveTarget, translations: StatusTranslations): Ticket {
  const ticket = closableTicket(item, `moved to ${IDE_STATUS_LABEL[to]}`);
  const status = typeof item.metadata.status === 'string' ? item.metadata.status : 'no status';
  const from = IDE_STATUSES.find((candidate) => NEXT_STATUS[candidate] === to)!;
  if (matchStatus(status, translations) !== from) {
    throw new Error(
      `${item.externalId} is ${status}, not ${IDE_STATUS_LABEL[from]}, so it cannot be moved to ${IDE_STATUS_LABEL[to]}.`,
    );
  }
  return ticket;
}

/**
 * A step along the flow: the ticket, or an error when it is not a plain Jira ticket whose status, read with the owner's
 * translations, sits right before or after `to`.
 */
export function steppableTicket(item: IntakeItem, to: FlowStep, translations: StatusTranslations): Ticket {
  const ticket = closableTicket(item, `moved to ${STEP_LABEL[to]}`);
  const status = typeof item.metadata.status === 'string' ? item.metadata.status : 'no status';
  const { next, previous } = flowNeighbours(matchStatus(status, translations));
  if (to !== next && to !== previous) {
    throw new Error(`${item.externalId} is ${status}, one step too far to move to ${STEP_LABEL[to]}.`);
  }
  return ticket;
}

/** The ticket, or an error when the item is not a plain Jira ticket on an Atlassian site. */
export function closableTicket(item: IntakeItem, action = 'closed as Won’t Do'): Ticket {
  if (item.kind !== 'jira') {
    throw new Error(`${item.externalId} is not a Jira ticket, so it cannot be ${action}.`);
  }
  if (!JIRA_KEY.test(item.externalId)) throw new Error(`${item.externalId} is not a Jira key.`);
  const link = /^https:\/\/([a-z0-9-]+\.atlassian\.net)\/browse\/([^/?#]+)$/i.exec(item.url);
  if (!link || link[2] !== item.externalId) throw new Error(`${item.url} is not a Jira link to ${item.externalId}.`);
  return { key: item.externalId, site: link[1]!.toLowerCase(), title: item.title };
}
