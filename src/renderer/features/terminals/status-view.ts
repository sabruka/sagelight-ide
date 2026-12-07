import type { SessionStatus } from '@shared/domain';

export interface StatusView {
  /** Short text for the session's tab tooltip. */
  label: string;
  /** Tailwind classes for the status dot. */
  dot: string;
}

const OUTCOME_DOTS = {
  done: 'bg-good',
  blocked: 'bg-bad',
  failed: 'bg-bad',
  'needs-decision': 'bg-warn',
  quiet: 'bg-fg-faint',
} as const;

export function statusView(status: SessionStatus): StatusView {
  switch (status.state) {
    case 'working':
      return { label: 'working', dot: 'bg-busy animate-pulse' };
    case 'needs-you':
      return { label: status.why || 'needs you', dot: 'bg-warn' };
    case 'stopped':
      return {
        label: status.line ?? 'waiting for input',
        dot: status.outcome ? OUTCOME_DOTS[status.outcome] : 'bg-fg-faint',
      };
    case 'exited':
      return { label: `exited (${status.exitCode})`, dot: 'ring-1 ring-fg-faint ring-inset' };
  }
}
