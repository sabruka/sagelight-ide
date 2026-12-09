// Where a Jira ticket stands, from the status and assignee metadata its source gave it. Shared: main records the
// tickets the owner worked on, and the renderer lights their rows.

import type { IntakeItem } from './domain';
import { ideStatusOf, type IdeStatus } from './statuses';

const NOT_STARTED: readonly (IdeStatus | null)[] = ['to-do', 'icebox'];
const FINISHED: readonly (IdeStatus | null)[] = ['done', 'wont-do'];

const hasStatus = ({ metadata }: IntakeItem): boolean =>
  typeof metadata.status === 'string' && metadata.status.trim() !== '';

/** Work has started: any status but To Do or Icebox and their translations (In Progress, In Review, In QA, Blocked). */
export const ticketStarted = (item: IntakeItem): boolean => hasStatus(item) && !NOT_STARTED.includes(ideStatusOf(item));

/** The work is over: Done or Won't Do, or one of their translations. */
export const ticketFinished = (item: IntakeItem): boolean => FINISHED.includes(ideStatusOf(item));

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
