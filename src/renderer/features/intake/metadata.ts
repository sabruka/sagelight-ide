// Reads the source facts Intake shows from `IntakeItem.metadata`. The sources own the key names;
// every key this file reads is listed here so a rename is a one-line change.

import { approvers, type IntakeItem, type MetadataValue } from '@shared/domain';
import { calendarDaysBetween, formatDay, parseDate } from '../../ui/time';
import type { Tone } from '../../ui/tone';
import { IDE_STATUSES, type IdeStatus } from '@shared/statuses';
import { heldByNobody, ticketFinished } from '@shared/tickets';

type Metadata = IntakeItem['metadata'];

export type CiState = 'passing' | 'failing' | 'pending';

const CI_KEYS = ['ci', 'checks'] as const;

const CI_STATES: Readonly<Record<string, CiState>> = {
  passing: 'passing',
  passed: 'passing',
  success: 'passing',
  failing: 'failing',
  failed: 'failing',
  failure: 'failing',
  error: 'failing',
  pending: 'pending',
  running: 'pending',
  queued: 'pending',
  in_progress: 'pending',
};

/** The PR's CI state, or null when the source did not report one. */
function readCi(metadata: Metadata): CiState | null {
  for (const key of CI_KEYS) {
    const value = metadata[key];
    if (typeof value === 'string') {
      const state = CI_STATES[value.toLowerCase()];
      if (state) return state;
    }
  }
  return null;
}

export const isReadyToPickUp = (metadata: Metadata): boolean => metadata.assignment === 'unassigned';

/** Logins whose latest review approves the PR. */
export const readApprovers = (metadata: Metadata): string[] => approvers(metadata.approvedBy);

/** Comments on an approved PR still waiting on its author, and who left them. */
export const readUnanswered = (metadata: Metadata): { count: number; from: string[] } => ({
  count: typeof metadata.unanswered === 'number' ? metadata.unanswered : 0,
  from: approvers(metadata.unansweredFrom),
});

/** "alice, bob +1": the first `shown` approvers, then how many more. */
export function approversLabel(approvers: readonly string[], shown = 2): string {
  const more = approvers.length - shown;
  return approvers.slice(0, shown).join(', ') + (more > 0 ? ` +${more}` : '');
}

export interface Highlight {
  key: string;
  text: string;
  tone: Tone;
  /** A neutral fact drawn as a grey badge, like DRAFT, instead of plain text. */
  badge?: true;
  /** Clicking the badge opens this: the Slack message that asked for the PR's review. */
  opens?: 'review-request';
}

/** How long Review requested shows after the review channel asked for a PR's review. */
const REVIEW_REQUEST_SHOWN_MS = 48 * 3_600_000;

const text = (value: MetadataValue | undefined): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : typeof value === 'number' ? String(value) : null;

const CI_HIGHLIGHT: Record<CiState, Omit<Highlight, 'key'>> = {
  passing: { text: 'CI passing', tone: 'good' },
  failing: { text: 'CI failing', tone: 'bad' },
  pending: { text: 'CI running', tone: 'warn' },
};

function dueHighlight(value: string, now: Date): Omit<Highlight, 'key'> {
  const due = parseDate(value);
  if (!due) return { text: `due ${value}`, tone: 'neutral' };
  const days = calendarDaysBetween(now, due);
  if (days < 0) return { text: `overdue ${-days}d`, tone: 'bad' };
  if (days === 0) return { text: 'due today', tone: 'bad' };
  if (days === 1) return { text: 'due tomorrow', tone: 'warn' };
  return { text: `due ${formatDay(due)}`, tone: 'neutral' };
}

/** Jira's status categories: every status, whatever a board calls it, belongs to one. */
type StatusCategory = 'to-do' | 'in-progress' | 'done';

const DONE_WORDS =
  /\b(done|closed|resolved|complete|completed|won'?t do|cancell?ed|released|shipped|abandoned|declined|obsolete|rejected)\b/i;
const WAITING_WORDS =
  /\b(waiting|awaiting|ready|backlog|triage|todo|to do|new|open|selected|refined|next|planned|icebox)\b/i;
const MOVING_WORDS =
  /\b(progress|review|qa|test|testing|verify|verification|validation|doing|development|implementing|deploying)\b/i;

const IDE_CATEGORY: Readonly<Record<IdeStatus, StatusCategory>> = {
  'to-do': 'to-do',
  selected: 'to-do',
  icebox: 'to-do',
  'in-progress': 'in-progress',
  'in-review': 'in-progress',
  'in-qa': 'in-progress',
  done: 'done',
  'wont-do': 'done',
};

/**
 * A status's category: Jira's own when the scout gave it, else the status the owner's translations make it, else read
 * from the name, for tickets stored before Sagelight asked for it. Done words win, then waiting words ("Waiting for
 * Review" waits), then work-in-flight words.
 */
function statusCategory(status: string, metadata: Metadata): StatusCategory {
  const category = metadata.statusCategory;
  if (category === 'to-do' || category === 'in-progress' || category === 'done') return category;
  const ide = IDE_STATUSES.find((candidate) => candidate === metadata.ideStatus);
  if (ide) return IDE_CATEGORY[ide];
  if (DONE_WORDS.test(status)) return 'done';
  if (WAITING_WORDS.test(status)) return 'to-do';
  return MOVING_WORDS.test(status) ? 'in-progress' : 'to-do';
}

/** Waiting is a grey badge, in flight green, done red: a done ticket should have left Intake, so it is worth a look. */
const STATUS_TONE: Record<StatusCategory, Pick<Highlight, 'tone' | 'badge'>> = {
  'to-do': { tone: 'neutral', badge: true },
  'in-progress': { tone: 'good' },
  done: { tone: 'bad' },
};

/**
 * The handful of facts a row shows inline, in display order. `workedOn`: the owner worked on the ticket, so one nobody
 * holds now says so, until it is finished.
 */
export function metadataHighlights(
  metadata: Metadata,
  now: Date,
  { workedOn = false }: { workedOn?: boolean } = {},
): Highlight[] {
  const highlights: Highlight[] = [];
  const status = text(metadata.status);
  // Jira metadata always carries `assignment`; nothing else does.
  const isTicket = typeof metadata.assignment === 'string';
  if (status && isTicket) {
    // Jira's own name, as is: the translations only decide its color.
    highlights.push({ key: 'status', text: status, ...STATUS_TONE[statusCategory(status, metadata)] });
  } else if (status) highlights.push({ key: 'status', text: status, tone: 'neutral' });
  if (isTicket && metadata.flagged === true) highlights.push({ key: 'flag', text: 'Has Flag', tone: 'bad' });
  if (isTicket && metadata.pullRequestsMerged === true) {
    highlights.push({ key: 'merged', text: 'PR(s) Merged', tone: 'info' });
  }
  const assignedTo = isTicket ? text(metadata.assignedTo) : null;
  if (assignedTo) highlights.push({ key: 'assignee', text: `Assigned to: ${assignedTo}`, tone: 'info' });
  else if (isTicket && workedOn && heldByNobody({ metadata }) && !ticketFinished({ metadata })) {
    highlights.push({ key: 'assignee', text: 'Assigned to: Unassigned', tone: 'info' });
  }
  // PR metadata always carries `approvals`; nothing else does.
  const isPr = typeof metadata.approvals === 'number';
  const author = isPr && metadata.role !== 'author' ? text(metadata.author) : null;
  if (author) highlights.push({ key: 'author', text: `Author: ${author}`, tone: 'info' });
  const priority = text(metadata.priority);
  if (priority) highlights.push({ key: 'priority', text: priority, tone: 'neutral' });
  const severity = text(metadata.severity);
  if (severity) highlights.push({ key: 'severity', text: severity, tone: 'neutral' });
  const due = text(metadata.due);
  if (due) highlights.push({ key: 'due', ...dueHighlight(due, now) });
  if (isPr && metadata.draft === true) highlights.push({ key: 'draft', text: 'DRAFT', tone: 'neutral', badge: true });
  const ci = readCi(metadata);
  if (ci) highlights.push({ key: 'ci', ...CI_HIGHLIGHT[ci] });
  if (isPr && metadata.approvals === 0 && metadata.reviewDecision !== 'approved') {
    highlights.push({ key: 'approval', text: 'Needs approval', tone: 'bad' });
  }
  const requestedAt = isPr ? text(metadata.reviewRequestedAt) : null;
  if (requestedAt && now.getTime() - Date.parse(requestedAt) < REVIEW_REQUEST_SHOWN_MS) {
    const opens = text(metadata.reviewRequestUrl) ? { opens: 'review-request' as const } : {};
    highlights.push({ key: 'review-requested', text: 'Review requested', tone: 'info', ...opens });
  }
  const channel = text(metadata.channel);
  if (channel) highlights.push({ key: 'channel', text: channel, tone: 'neutral' });
  return highlights;
}
