import type { SessionStatus, TerminalEvent, TerminalId, TerminalSession } from '@shared/domain';
import type { SettingsStore } from '../../domain/ports';

/** The one-line reason to alert the owner about a session that just moved to `status`, or null. */
export function alertReason(status: SessionStatus): string | null {
  if (status.state === 'needs-you') return status.why;
  // A stop with no status line is a plain chat turn, and `quiet:` asks for silence.
  if (status.state === 'stopped' && status.outcome !== null && status.outcome !== 'quiet') return status.line;
  return null;
}

/** Sessions waiting on the owner: asking for input or permission, or stopped on a decision. */
export function badgeCount(statuses: readonly SessionStatus[]): number {
  return statuses.filter(
    (status) => status.state === 'needs-you' || (status.state === 'stopped' && status.outcome === 'needs-decision'),
  ).length;
}

export interface SessionAlertsDeps {
  sessions: { list(): readonly TerminalSession[]; onEvent(listener: (event: TerminalEvent) => void): () => void };
  settings: Pick<SettingsStore, 'get'>;
  /** desktop.notify in production. */
  notify: (title: string, body: string, onClick: () => void) => void;
  /** desktop.setBadgeCount in production. */
  setBadge: (count: number) => void;
  /** Brings the window forward on the session; runs only when the owner clicks a notification. */
  focus: (id: TerminalId) => void;
}

/** Notifies on sessions that need the owner and keeps the badge in step. Costs no model calls. Returns a stop function. */
export function watchSessionAlerts(deps: SessionAlertsDeps): () => void {
  return deps.sessions.onEvent((event) => {
    if (event.type !== 'status') return;
    const enabled = deps.settings.get().notifications;
    const sessions = deps.sessions.list();
    const reason = alertReason(event.status);
    const session = sessions.find((candidate) => candidate.id === event.id);
    if (enabled && reason !== null && session) deps.notify(session.title, reason, () => deps.focus(event.id));
    deps.setBadge(enabled ? badgeCount(sessions.map((candidate) => candidate.status)) : 0);
  });
}
