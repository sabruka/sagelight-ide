// How inbox data looks. Rows read these tables instead of branching on kind, source or state.

import type {
  BumpDirection,
  Horizon,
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
  /** Whether the external id means something to the owner (PLAT-482, org/repo#12) or is an opaque Slack id. */
  showsId: boolean;
}

export const KIND_PRESENTATION: Record<ItemKind, KindPresentation> = {
  jira: {
    label: 'Jira',
    plural: 'Jira',
    accent: 'text-sky-300 bg-sky-400/10 ring-sky-400/20',
    icon: 'ticket',
    showsId: true,
  },
  slack: {
    label: 'Slack',
    plural: 'Slack',
    accent: 'text-violet-300 bg-violet-400/10 ring-violet-400/20',
    icon: 'hash',
    showsId: false,
  },
  'github-pr': {
    label: 'PR',
    plural: 'PRs',
    accent: 'text-teal-300 bg-teal-400/10 ring-teal-400/20',
    icon: 'pull-request',
    showsId: true,
  },
  'github-issue': {
    label: 'Issue',
    plural: 'Issues',
    accent: 'text-orange-300 bg-orange-400/10 ring-orange-400/20',
    icon: 'issue',
    showsId: true,
  },
};

export const DIRECTION_PRESENTATION: Record<BumpDirection, { icon: IconName; className: string }> = {
  up: { icon: 'arrow-up', className: 'text-emerald-300' },
  down: { icon: 'arrow-down', className: 'text-amber-300' },
};

export const HORIZON_LABEL: Record<Horizon, string> = { short: 'short', long: 'long' };

export const RANKED_BY_LABEL: Record<RankedBy, string> = { claude: 'Claude', heuristic: 'heuristic fallback' };

export const SOURCE_LABEL: Record<SourceId, string> = { jira: 'Jira', slack: 'Slack', github: 'GitHub' };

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
        detail: `${status.count} items, ${formatRelative(status.finishedAt, now)}`,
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
