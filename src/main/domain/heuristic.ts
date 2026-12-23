// Deterministic, model-free ranking: the fallback when Claude ranking fails, and the placement for items that
// arrive between Claude rankings.

import {
  approvers,
  type IntakeItem,
  type ItemId,
  type ItemKind,
  type MetadataValue,
  type Ranking,
} from '@shared/domain';
import type { Clock, Prioritizer, RankingResult } from './ports';

/** A ranking without its position: position is decided by the display order. */
export type Assessment = Omit<Ranking, 'rank'>;

type Metadata = IntakeItem['metadata'];
type Base = { score: number; reason: string };

const JIRA_PRIORITY: Readonly<Record<string, number>> = {
  blocker: 75,
  critical: 72,
  highest: 70,
  high: 60,
  medium: 45,
  low: 30,
  lowest: 20,
};

/** The owner's own open, non-draft PRs are their work in flight: they outweigh other work of the same urgency. */
const OWN_PR_BOOST = 15;
/** A change request on the owner's PR, and comments waiting on them, which ask for the same. */
const CHANGES_REQUESTED = 58;

function githubPr(m: Metadata): Base {
  if (m.role === 'review-requested') return { score: 70, reason: 'Review requested' };
  const base = ownPr(m);
  return m.draft === true ? base : { ...base, score: base.score + OWN_PR_BOOST };
}

function ownPr(m: Metadata): Base {
  if (m.ci === 'failing') return { score: 62, reason: 'CI failing on your PR' };
  if (m.reviewDecision === 'changes-requested')
    return { score: CHANGES_REQUESTED, reason: 'Changes requested on your PR' };
  const waiting = typeof m.unanswered === 'number' ? m.unanswered : 0;
  // Comments waiting on the owner ask for changes as much as a change request does, approved or not.
  if (waiting > 0) return { score: CHANGES_REQUESTED, reason: waitingReason(m, waiting) };
  if (m.reviewDecision === 'approved') return { score: 52, reason: approvedReason(m) };
  return { score: m.draft === true ? 25 : 35, reason: m.draft === true ? 'Your draft PR' : 'Your open PR' };
}

/** "Approved (jo-lee), but 2 comments wait on you (wongbsn, emmafattori14)"; unapproved, "1 comment waits on you". */
function waitingReason(m: Metadata, count: number): string {
  const comments = count === 1 ? '1 comment waits' : `${count} comments wait`;
  const from = approvers(m.unansweredFrom);
  const waits = `${comments} on you${from.length > 0 ? ` (${from.join(', ')})` : ''}`;
  if (m.reviewDecision !== 'approved') return waits.charAt(0).toUpperCase() + waits.slice(1);
  const names = approvers(m.approvedBy);
  return `${names.length > 0 ? `Approved (${names.join(', ')})` : 'Approved'}, but ${waits}`;
}

/** "Approved (alice, bob) with passing CI": who approved, then where CI stands. */
function approvedReason(m: Metadata): string {
  const names = approvers(m.approvedBy);
  const who = names.length > 0 ? `Approved (${names.join(', ')})` : 'Approved';
  if (m.ci === 'passing') return `${who} with passing CI`;
  if (m.ci === 'pending') return `${who}; CI pending`;
  return who;
}

function jira(m: Metadata): Base {
  if (m.assignment === 'unassigned') return { score: 25, reason: 'Ready to pick up' };
  const priority = typeof m.priority === 'string' ? m.priority : null;
  const score = priority ? JIRA_PRIORITY[priority.toLowerCase()] : undefined;
  return score === undefined ? { score: 40, reason: 'Assigned to you' } : { score, reason: `${priority} priority` };
}

/** Keyed by `alertType`. Alerts outrank everything but an overdue blocker: production is on fire for the team. */
const ALERT_BASE: Readonly<Record<string, Base>> = {
  'datadog-incident': { score: 90, reason: 'Active incident' },
  'datadog-monitor': { score: 85, reason: 'Monitor alerting' },
  'sentry-issue': { score: 78, reason: 'Unresolved Sentry issue' },
};

function alert(m: Metadata): Base {
  const warning = m.alertType === 'datadog-monitor' && String(m.status).toLowerCase() === 'warn';
  const base = warning
    ? { score: 72, reason: 'Monitor warning' }
    : (ALERT_BASE[String(m.alertType)] ?? { score: 80, reason: 'On-call alert' });
  const severity = typeof m.severity === 'string' ? ` (${m.severity})` : '';
  const team = typeof m.team === 'string' ? ` for ${m.team}` : '';
  return { score: base.score, reason: `${base.reason}${severity}${team}` };
}

function slack(m: Metadata): Base {
  if (m.reviewRequest === true) {
    // Asked of the owner: weighed like a review-requested PR, often the same review. Asked of the team in a channel:
    // whoever picks it up, so below the owner's assigned tickets (40) and open PRs (35).
    return m.isDm === true || m.mention === true
      ? { score: 70, reason: 'Review requested on Slack' }
      : { score: 30, reason: 'Review asked of the team on Slack' };
  }
  const reason =
    m.onCall === true ? 'Unanswered on-call question' : m.isDm === true ? 'Unanswered DM' : 'Unanswered mention';
  return { score: 65, reason };
}

const BASE: Readonly<Record<ItemKind, (m: Metadata) => Base>> = {
  'github-pr': githubPr,
  'github-issue': () => ({ score: 40, reason: 'Issue assigned to you' }),
  slack,
  jira,
  alert,
};

const DAY_MS = 86_400_000;

/** Whole local calendar days from `now` to a `YYYY-MM-DD` date; null when unparseable. */
function daysUntil(due: MetadataValue | undefined, now: Date): number | null {
  const match = typeof due === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(due) : null;
  if (!match) return null;
  const dueDay = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((dueDay - today) / DAY_MS);
}

function dueBonus(days: number | null): Base | null {
  if (days === null || days > 7) return null;
  if (days < 0) return { score: 25, reason: `overdue by ${-days}d` };
  if (days === 0) return { score: 20, reason: 'due today' };
  return { score: days <= 2 ? 15 : 5, reason: `due in ${days}d` };
}

export function assess(item: IntakeItem, now: Date): Assessment {
  const base = BASE[item.kind](item.metadata);
  const days = daysUntil(item.metadata.due, now);
  const due = dueBonus(days);
  const score = Math.min(100, base.score + (due?.score ?? 0));
  const shortTerm = score >= 60 || (days !== null && days <= 2);
  return {
    score,
    horizon: shortTerm ? 'short' : 'long',
    rationale: due ? `${base.reason}; ${due.reason}` : base.reason,
  };
}

/** How long an item has waited: a PR since it was opened, anything else since its last update. */
const waitingSince = (item: IntakeItem): string =>
  typeof item.metadata.createdAt === 'string' ? item.metadata.createdAt : item.updatedAt;

/** Highest score first; ties go to the item that has waited longest (the oldest PR), then by id so the order is stable. */
export function heuristicRankings(items: readonly IntakeItem[], now: Date): Map<ItemId, Ranking> {
  const assessed = items.map((item) => ({ item, assessment: assess(item, now) }));
  assessed.sort(
    (a, b) =>
      b.assessment.score - a.assessment.score ||
      waitingSince(a.item).localeCompare(waitingSince(b.item)) ||
      a.item.id.localeCompare(b.item.id),
  );
  return new Map(assessed.map(({ item, assessment }, index) => [item.id, { rank: index + 1, ...assessment }]));
}

export class HeuristicPrioritizer implements Prioritizer {
  constructor(private readonly clock: Clock) {}

  async rank(items: readonly IntakeItem[]): Promise<RankingResult> {
    return { rankings: heuristicRankings(items, this.clock.now()), rankedBy: 'heuristic' };
  }
}
