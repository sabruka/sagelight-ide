// How Intake data looks. Rows read these tables instead of branching on kind, source or state.

import type {
  BumpDirection,
  FocusId,
  Horizon,
  IntakeItem,
  IntakeGroupId,
  ItemKind,
  ItemVisibility,
  RankedBy,
  SourceId,
  SourceStatus,
} from '@shared/domain';
import type { IconName } from '../../ui/Icon';
import { formatRelative, formatWhen, parseDate } from '../../ui/time';
import type { Tone } from '../../ui/tone';

interface KindPresentation {
  label: string;
  /** Filter label. */
  plural: string;
  /** Badge colors. */
  accent: string;
  icon: IconName;
  /**
   * Whether the row shows the external id after the title: it means something to the owner (org/repo#12), and the
   * title doesn't already lead with it (a Jira key, see rowTitle). Slack ids are opaque.
   */
  showsId: boolean;
}

export const KIND_PRESENTATION: Record<ItemKind, KindPresentation> = {
  jira: {
    label: 'Jira',
    plural: 'Jira',
    accent: 'text-kind-jira bg-kind-jira/10 ring-kind-jira/20',
    icon: 'ticket',
    showsId: false,
  },
  slack: {
    label: 'Slack',
    plural: 'Slack',
    accent: 'text-kind-slack bg-kind-slack/10 ring-kind-slack/20',
    icon: 'hash',
    showsId: false,
  },
  'github-pr': {
    label: 'PR',
    plural: 'PRs',
    accent: 'text-kind-pr bg-kind-pr/10 ring-kind-pr/20',
    icon: 'pull-request',
    showsId: true,
  },
  'github-issue': {
    label: 'Issue',
    plural: 'Issues',
    accent: 'text-kind-issue bg-kind-issue/10 ring-kind-issue/20',
    icon: 'issue',
    showsId: true,
  },
  // Production is the one place red means the kind: an alert is urgent by nature.
  alert: {
    label: 'Alert',
    plural: 'Alerts',
    accent: 'text-bad bg-bad/10 ring-bad/20',
    icon: 'alert',
    showsId: true,
  },
};

/** The title a row shows: a Jira ticket leads with its key, "PLAT-482: Fix the login timeout". */
export function rowTitle(item: IntakeItem): string {
  if (item.kind !== 'jira' || item.title.startsWith(`${item.externalId}:`)) return item.title;
  return `${item.externalId}: ${item.title}`;
}

export const DIRECTION_PRESENTATION: Record<BumpDirection, { icon: IconName; className: string }> = {
  up: { icon: 'arrow-up', className: 'text-good' },
  down: { icon: 'arrow-down', className: 'text-warn' },
};

export const HORIZON_LABEL: Record<Horizon, string> = { short: 'short', long: 'long' };

export const RANKED_BY_LABEL: Record<RankedBy, string> = { claude: 'Claude', heuristic: 'heuristic fallback' };

export const SOURCE_LABEL: Record<SourceId, string> = {
  jira: 'Jira',
  slack: 'Slack',
  github: 'GitHub',
  alerts: 'Alerts',
};

interface GroupPresentation {
  label: string;
  /** Why these items sit here, shown beside the group header. */
  hint: string;
}

export const FOCUS_PRESENTATION: Record<FocusId, GroupPresentation & { icon: IconName }> = {
  features: {
    label: 'Features',
    hint: 'Jira work and GitHub issues; sprint work first, in progress before to do',
    icon: 'ticket',
  },
  support: { label: 'Support', hint: 'PRs and Slack requests waiting on your review', icon: 'pull-request' },
  'on-call': { label: 'On-Call', hint: 'On-call channel questions and team alerts', icon: 'alert' },
};

export const GROUP_PRESENTATION: Record<IntakeGroupId, GroupPresentation> = {
  pinned: { label: 'Pinned', hint: 'Added by you, and Slack messages that surely need you' },
  ...FOCUS_PRESENTATION,
  rest: { label: 'Everything else', hint: 'In ranked order' },
};

export interface SourceChip {
  tone: Tone;
  text: string;
  /** Tooltip. */
  detail: string;
  pulse: boolean;
  /** The chip links to Settings. */
  needsSetup: boolean;
}

export function describeSource(status: SourceStatus, now: Date): SourceChip {
  const chip = { pulse: false, needsSetup: false };
  switch (status.state) {
    case 'idle':
      return { ...chip, tone: 'neutral', text: 'idle', detail: 'Not refreshed yet' };
    case 'running':
      return { ...chip, tone: 'info', text: 'refreshing', detail: 'Refreshing now', pulse: true };
    case 'ok':
      return {
        ...chip,
        tone: 'good',
        text: String(status.count),
        detail: status.notice
          ? `${status.count} items, ${formatRelative(status.finishedAt, now)}\n${status.notice}`
          : `${status.count} items, ${formatRelative(status.finishedAt, now)}`,
      };
    case 'error':
      return { ...chip, tone: 'bad', text: 'failed', detail: status.message };
    case 'needs-setup':
      return { ...chip, tone: 'warn', text: 'needs setup', detail: status.hint, needsSetup: true };
  }
}

/** The second line of a hidden row: why it is hidden and when it comes back. */
export function describeHidden(visibility: ItemVisibility, now: Date): string | null {
  switch (visibility.state) {
    case 'active':
      return null;
    case 'parked': {
      const reason = visibility.reason ? `: ${visibility.reason}` : '';
      return `Parked ${formatRelative(visibility.at, now)}${reason}. Returns when it changes.`;
    }
    case 'snoozed': {
      const until = parseDate(visibility.until);
      return `Snoozed until ${until ? formatWhen(until, now) : visibility.until}`;
    }
  }
}
