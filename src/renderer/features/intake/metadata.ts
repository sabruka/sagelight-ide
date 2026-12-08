// Reads the source facts Intake shows from `IntakeItem.metadata`. The sources own the key names;
// every key this file reads is listed here so a rename is a one-line change.

import { approvers, type IntakeItem, type MetadataValue } from '@shared/domain';
import { calendarDaysBetween, formatDay, parseDate } from '../../ui/time';
import type { Tone } from '../../ui/tone';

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

/** The handful of facts a row shows inline, in display order. */
export function metadataHighlights(metadata: Metadata, now: Date): Highlight[] {
  const highlights: Highlight[] = [];
  const status = text(metadata.status);
  if (status) highlights.push({ key: 'status', text: status, tone: 'neutral' });
  const priority = text(metadata.priority);
  if (priority) highlights.push({ key: 'priority', text: priority, tone: 'neutral' });
  const severity = text(metadata.severity);
  if (severity) highlights.push({ key: 'severity', text: severity, tone: 'neutral' });
  const due = text(metadata.due);
  if (due) highlights.push({ key: 'due', ...dueHighlight(due, now) });
  // PR metadata always carries `approvals`; nothing else does.
  const isPr = typeof metadata.approvals === 'number';
  if (isPr && metadata.draft === true) highlights.push({ key: 'draft', text: 'DRAFT', tone: 'neutral', badge: true });
  const ci = readCi(metadata);
  if (ci) highlights.push({ key: 'ci', ...CI_HIGHLIGHT[ci] });
  if (isPr && metadata.approvals === 0 && metadata.reviewDecision !== 'approved') {
    highlights.push({ key: 'approval', text: 'Needs approval', tone: 'bad' });
  }
  const requestedAt = isPr ? text(metadata.reviewRequestedAt) : null;
  if (requestedAt && now.getTime() - Date.parse(requestedAt) < REVIEW_REQUEST_SHOWN_MS) {
    highlights.push({ key: 'review-requested', text: 'Review requested', tone: 'info' });
  }
  const channel = text(metadata.channel);
  if (channel) highlights.push({ key: 'channel', text: channel, tone: 'neutral' });
  return highlights;
}
