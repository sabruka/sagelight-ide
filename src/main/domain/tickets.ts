// Which Jira tickets the owner may close from Intake. Checked before Claude is asked, so a refused one never reaches it.

import type { IntakeItem } from '@shared/domain';
import { JIRA_KEY } from './metadata';

/** What TicketActions needs to find a ticket: its key, its site's host, and its title for messages. */
export interface Ticket {
  key: string;
  site: string;
  title: string;
}

/** Move Ticket to In Review: the ticket, or an error when it is not a plain Jira ticket that is In Progress. */
export function movableToInReview(item: IntakeItem): Ticket {
  const ticket = closableTicket(item, 'moved to In Review');
  const status = typeof item.metadata.status === 'string' ? item.metadata.status : 'no status';
  if (status.trim().toLowerCase() !== 'in progress') {
    throw new Error(`${item.externalId} is ${status}, not In Progress, so it cannot be moved to In Review.`);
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
