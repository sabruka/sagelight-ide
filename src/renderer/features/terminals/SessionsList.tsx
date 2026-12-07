import { sessions, useSessions } from './sessions-store';
import { statusView } from './status-view';

/** Live and past sessions with status, shown in the left column under the nav. */
export function SessionsList() {
  const { live, past, selected } = useSessions();

  if (live.length === 0 && past.length === 0) {
    return <div className="px-2 py-2 text-xs text-neutral-500">No sessions yet.</div>;
  }
  return (
    <section aria-label="Sessions" className="flex flex-col gap-0.5 text-xs">
      <ul aria-label="Live sessions">
        {live.map((session) => {
          const view = statusView(session.status);
          return (
            <li key={session.id}>
              <button
                type="button"
                aria-current={session.id === selected ? 'true' : undefined}
                onClick={() => sessions.select(session.id)}
                className={`flex w-full flex-col rounded px-2 py-1 text-left ${
                  session.id === selected
                    ? 'bg-neutral-800 text-neutral-50'
                    : 'text-neutral-300 hover:bg-neutral-800/60'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${view.dot}`} />
                  <span className="truncate">{session.title}</span>
                </span>
                <span className="truncate pl-3 text-neutral-500" data-status={session.status.state}>
                  {view.label}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {past.length > 0 && (
        <>
          <div role="separator" className="mt-2 border-t border-neutral-800 px-2 pt-2 text-neutral-500 uppercase">
            Past
          </div>
          <ul aria-label="Past sessions">
            {past.map((session) => (
              <li key={session.claudeSessionId} className="flex items-center gap-1 px-2 py-1 text-neutral-400">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{session.title}</span>
                  <span className="truncate text-neutral-600">{statusView(session.lastStatus).label}</span>
                </span>
                <button
                  type="button"
                  aria-label={`Resume ${session.title}`}
                  onClick={() => void sessions.resume(session.claudeSessionId)}
                  className="rounded px-1.5 py-0.5 text-neutral-300 hover:bg-neutral-800"
                >
                  Resume
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
