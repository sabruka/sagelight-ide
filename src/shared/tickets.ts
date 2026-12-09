// Where a Jira ticket stands, from the status and assignee metadata its source gave it. Shared: main records the
// tickets the owner worked on, and the renderer lights their rows.

import type { IntakeItem } from './domain';

/** Jira statuses that mean work has not started. Any other status (In Progress, In Review, QA, Blocked) has. */
const NOT_STARTED = new Set(['to do', 'todo', 'backlog', 'open', 'new', 'ready', 'selected for development']);

/** Jira statuses that mean the work is over. */
const FINISHED = new Set(['done', 'closed', 'resolved', "won't do", 'cancelled', 'canceled']);

const status = ({ metadata }: IntakeItem): string | null =>
  typeof metadata.status === 'string' ? metadata.status.trim().toLowerCase() : null;

export const ticketStarted = (item: IntakeItem): boolean => {
  const current = status(item);
  return current !== null && !NOT_STARTED.has(current);
};

export const ticketFinished = (item: IntakeItem): boolean => FINISHED.has(status(item) ?? '');

/** Someone other than the owner holds the ticket (`assignedTo`, set only then). */
export const heldBySomeoneElse = ({ metadata }: IntakeItem): boolean =>
  typeof metadata.assignedTo === 'string' && metadata.assignedTo !== '';

/** A Jira ticket the owner holds (one stored without an assignment counts) that has started and is not finished. */
export const ownTicketUnderway = (item: IntakeItem): boolean =>
  item.kind === 'jira' &&
  item.metadata.assignment !== 'unassigned' &&
  !heldBySomeoneElse(item) &&
  ticketStarted(item) &&
  !ticketFinished(item);
