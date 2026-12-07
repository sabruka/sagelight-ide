import { describe, expect, it, vi } from 'vitest';
import type { SessionStatus, TerminalEvent, TerminalId, TerminalSession } from '@shared/domain';
import { InMemorySettingsStore } from '../settings/in-memory-settings-store';
import { watchSessionAlerts } from './session-alerts';

function setup(notifications = true) {
  const sessions = new Map<TerminalId, TerminalSession>();
  let emit: (event: TerminalEvent) => void = () => {};
  const deps = {
    sessions: {
      list: () => [...sessions.values()],
      onEvent: (listener: (event: TerminalEvent) => void) => {
        emit = listener;
        return () => {};
      },
    },
    settings: new InMemorySettingsStore({ notifications }),
    notify: vi.fn(),
    setBadge: vi.fn(),
    focus: vi.fn(),
  };
  watchSessionAlerts(deps);
  const move = (id: string, status: SessionStatus) => {
    const session = { id: id as TerminalId, title: `Session ${id}`, status } as TerminalSession;
    sessions.set(session.id, session);
    emit({ type: 'status', id: session.id, status, claudeSessionId: null });
  };
  return { deps, move };
}

const stopped = (outcome: 'done' | 'blocked' | 'needs-decision' | 'failed' | 'quiet' | null, line: string | null) =>
  ({ state: 'stopped', outcome, line }) as const;

describe('watchSessionAlerts', () => {
  it('notifies with the one-line reason when a session needs the owner or stops with an outcome', () => {
    const { deps, move } = setup();
    move('a', { state: 'needs-you', why: 'Claude needs permission to use Bash' });
    for (const outcome of ['done', 'blocked', 'needs-decision', 'failed'] as const) {
      move('b', { state: 'working' });
      move('b', stopped(outcome, `${outcome}: reason`));
    }

    expect(deps.notify.mock.calls.map(([title, body]) => [title, body])).toEqual([
      ['Session a', 'Claude needs permission to use Bash'],
      ['Session b', 'done: reason'],
      ['Session b', 'blocked: reason'],
      ['Session b', 'needs-decision: reason'],
      ['Session b', 'failed: reason'],
    ]);
  });

  it('stays silent for quiet, plain chat turns, work and exits', () => {
    const { deps, move } = setup();
    move('a', stopped('quiet', 'quiet: nothing new'));
    move('a', stopped(null, 'Anything else?'));
    move('a', { state: 'working' });
    move('a', { state: 'exited', exitCode: 0 });

    expect(deps.notify).not.toHaveBeenCalled();
  });

  it('badges sessions that need the owner or a decision', () => {
    const { deps, move } = setup();
    move('a', { state: 'needs-you', why: 'permission' });
    move('b', stopped('needs-decision', 'needs-decision: a or b?'));
    move('c', stopped('done', 'done: ok'));
    move('a', { state: 'working' });

    expect(deps.setBadge.mock.calls.map(([count]) => count)).toEqual([1, 2, 2, 1]);
  });

  it('focuses the session when the owner clicks the notification', () => {
    const { deps, move } = setup();
    move('a', stopped('blocked', 'blocked: no access'));

    deps.notify.mock.calls[0]![2]();

    expect(deps.focus).toHaveBeenCalledWith('a');
  });

  it('shows nothing and clears the badge when notifications are off', () => {
    const { deps, move } = setup(false);
    move('a', { state: 'needs-you', why: 'permission' });

    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.setBadge).toHaveBeenCalledWith(0);
  });
});
