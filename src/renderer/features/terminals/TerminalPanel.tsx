import { useEffect, useRef, useState } from 'react';
import type { CustomCommand, TerminalId } from '@shared/domain';
import { sagelight } from '../../api';
import { useCurrentTheme } from '../../theme/current-theme';
import { THEMES } from '../../theme/themes';
import { sessions, useSessions } from './sessions-store';
import { statusView } from './status-view';
import { attach, fitAndFocus } from './xterms';

/** The terminal window's content: one tab per live session, a "+" menu, and an xterm per tab kept alive while hidden. */
export function TerminalPanel() {
  const { live, selected, error } = useSessions();
  const viewport = useRef<HTMLDivElement>(null);
  const { background } = THEMES[useCurrentTheme()].xterm;

  useEffect(() => {
    if (!viewport.current || selected === null) return;
    fitAndFocus(selected);
    const observer = new ResizeObserver(() => fitAndFocus(selected));
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, [selected]);

  return (
    <div className="flex h-full flex-col">
      <div aria-label="Terminal tabs" className="flex items-center gap-1 border-b border-line-soft px-2 py-1">
        {live.map((session) => (
          <div
            key={session.id}
            className={`flex items-center rounded text-xs ${
              session.id === selected ? 'bg-raised text-fg-strong' : 'text-fg-muted hover:bg-hover'
            }`}
          >
            <button
              type="button"
              aria-current={session.id === selected ? 'true' : undefined}
              title={statusView(session.status).label}
              onClick={() => sessions.select(session.id)}
              className="flex items-center gap-1.5 py-1 pl-2"
            >
              <span
                data-status={session.status.state}
                className={`size-1.5 rounded-full ${statusView(session.status).dot}`}
              />
              <span className="max-w-48 truncate">{session.title}</span>
            </button>
            <button
              type="button"
              aria-label={`Close ${session.title}`}
              onClick={() => void sessions.close(session.id)}
              className="px-1.5 py-1 text-fg-muted hover:text-fg-strong"
            >
              ×
            </button>
          </div>
        ))}
        <NewTerminalMenu />
      </div>
      {error && (
        <div role="alert" className="border-b border-bad/30 bg-bad/10 px-3 py-1 text-xs text-bad">
          {error}
        </div>
      )}
      <div ref={viewport} style={{ background }} className="relative min-h-0 flex-1">
        {live.map((session) => (
          <TerminalView key={session.id} id={session.id} visible={session.id === selected} />
        ))}
        {live.length === 0 && <p className="p-3 text-xs text-fg-muted">No terminals. Start one with +.</p>}
      </div>
    </div>
  );
}

function TerminalView({ id, visible }: { id: TerminalId; visible: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (container.current) attach(id, container.current);
  }, [id]);
  return <div ref={container} data-terminal={id} className={`absolute inset-0 p-1 ${visible ? '' : 'hidden'}`} />;
}

function NewTerminalMenu() {
  const [open, setOpen] = useState(false);
  const [commands, setCommands] = useState<readonly CustomCommand[]>([]);

  const toggle = () => {
    setOpen((value) => !value);
    if (!open) {
      sagelight.settings.get().then(
        (settings) => setCommands(settings.customCommands),
        () => setCommands([]),
      );
    }
  };
  const run = (action: () => Promise<void>) => {
    setOpen(false);
    void action();
  };
  const shellInFolder = async () => {
    const folder = await sessions.attempt(() => sagelight.settings.pickFolder());
    if (folder) await sessions.spawn({ kind: 'shell' }, folder);
  };

  const item = 'block w-full px-3 py-1 text-left hover:bg-hover';
  return (
    <div className="relative">
      <button
        type="button"
        aria-label="New terminal"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        className="rounded px-2 py-0.5 text-fg-muted hover:bg-hover hover:text-fg-strong"
      >
        +
      </button>
      {open && (
        <div
          role="menu"
          aria-label="New terminal"
          className="absolute top-full left-0 z-10 mt-1 min-w-44 rounded border border-line bg-panel py-1 text-xs shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => run(() => sessions.spawn({ kind: 'shell' }))}
          >
            Shell
          </button>
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => run(() => sessions.spawn({ kind: 'claude' }))}
          >
            Claude
          </button>
          {commands.map((command) => (
            <button
              key={command.label}
              type="button"
              role="menuitem"
              className={item}
              onClick={() => run(() => sessions.spawn({ kind: 'custom', ...command }))}
            >
              {command.label}
            </button>
          ))}
          <button type="button" role="menuitem" className={item} onClick={() => run(shellInFolder)}>
            Shell in folder…
          </button>
        </div>
      )}
    </div>
  );
}
