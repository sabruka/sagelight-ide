import type { SessionStatus } from '@shared/domain';

export interface StatusView {
  /** Short text for the session row. */
  label: string;
  /** Tailwind classes for the status dot. */
  dot: string;
}

const OUTCOME_DOTS = {
  done: 'bg-emerald-500',
  blocked: 'bg-rose-500',
  failed: 'bg-rose-500',
  'needs-decision': 'bg-amber-400',
  quiet: 'bg-neutral-500',
} as const;

export function statusView(status: SessionStatus): StatusView {
  switch (status.state) {
    case 'working':
      return { label: 'working', dot: 'bg-sky-500 animate-pulse' };
    case 'needs-you':
      return { label: status.why || 'needs you', dot: 'bg-amber-400' };
    case 'stopped':
      return {
        label: status.line ?? 'waiting for input',
        dot: status.outcome ? OUTCOME_DOTS[status.outcome] : 'bg-neutral-500',
      };
    case 'exited':
      return { label: `exited (${status.exitCode})`, dot: 'bg-neutral-700' };
  }
}
