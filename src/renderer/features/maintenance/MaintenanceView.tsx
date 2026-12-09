import { useCallback, useState, type ReactNode } from 'react';
import type { ClearResult, CloseWindowsResult, DockerReport, FinishedWindow, IsoDate } from '@shared/domain';
import { sagelight } from '../../api';
import { Button } from '../../ui/Button';
import { InlineError } from '../../ui/InlineError';
import { PageHeader } from '../../ui/PageHeader';
import { errorMessage, useRemote } from '../../ui/remote';
import { formatRelative } from '../../ui/time';
import { TERMINAL_APP_LABEL } from '../intake/item-launch';
import { Section } from '../settings/fields';
import { clearSummary, confirmClear, formatBytes, type Noun } from './format';

const DAY_MS = 86_400_000;

/** A section's fold: open until the owner folds it. */
function useFold() {
  const [collapsed, setCollapsed] = useState(false);
  return { collapsed, onToggle: () => setCollapsed((was) => !was) };
}
const DEFAULT_DAYS = 7;
const WORKTREE: Noun = { one: 'worktree', many: 'worktrees' };
const ENTRY: Noun = { one: 'entry', many: 'entries' };

/**
 * Leftovers on this machine: tabs and Spaces open on finished work, worktrees, Claude's temp files and Docker images,
 * each with a way to clear them.
 */
export function MaintenanceView() {
  const [generation, setGeneration] = useState(0);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Workspace Maintenance">
        <Button variant="ghost" icon="refresh" onClick={() => setGeneration((n) => n + 1)}>
          Check again
        </Button>
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-auto">
        <div key={generation} className="mx-auto grid max-w-4xl gap-6 px-6 py-5">
          <FinishedWindowsSection />
          <WorktreesSection />
          <TempSection />
          <DockerSection />
        </div>
      </div>
    </div>
  );
}

interface Row {
  key: string;
  lastUsed: IsoDate;
  sizeBytes: number | null;
  main: ReactNode;
  detail?: ReactNode;
}

function Rows({ rows, empty }: { rows: readonly Row[]; empty: string }) {
  const now = new Date();
  if (rows.length === 0) return <p className="py-2.5 text-meta text-fg-faint">{empty}</p>;
  return (
    <ul className="divide-y divide-line-soft">
      {rows.map((row) => (
        <li key={row.key} className="flex items-center gap-4 py-2">
          <div className="min-w-0 flex-1">
            <div className="truncate font-mono text-meta text-fg-strong">{row.main}</div>
            {row.detail && <div className="truncate text-micro text-fg-faint">{row.detail}</div>}
          </div>
          <span className="shrink-0 text-micro text-fg-muted">used {formatRelative(row.lastUsed, now)}</span>
          <span className="w-20 shrink-0 text-right text-micro text-fg tabular-nums">
            {row.sizeBytes === null ? '—' : formatBytes(row.sizeBytes)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function DaysStepper({ value, onChange }: { value: number; onChange: (days: number) => void }) {
  const set = (days: number) => onChange(Math.min(3650, Math.max(1, Math.round(days) || 1)));
  return (
    <span className="inline-flex items-center gap-1">
      <Button icon="chevron-down" aria-label="Fewer days" title="Fewer days" onClick={() => set(value - 1)} />
      <input
        type="number"
        min={1}
        max={3650}
        aria-label="Older than (days)"
        value={value}
        onChange={(event) => set(Number(event.target.value))}
        className="h-6 w-14 rounded bg-canvas px-2 text-center text-meta text-fg-strong tabular-nums ring-1 ring-line outline-none focus:ring-accent-500"
      />
      <Button icon="chevron-up" aria-label="More days" title="More days" onClick={() => set(value + 1)} />
    </span>
  );
}

interface ClearControlProps {
  noun: Noun;
  /** "worktrees", "files": the button reads "Clear <what> older than N days". */
  what: string;
  lastUsed: readonly IsoDate[];
  clear: (olderThanDays: number) => Promise<ClearResult>;
  cleared: () => void;
}

/** The days stepper, Clear, and its confirm. Counts what it would remove from the list on screen. */
function ClearControl({ noun, what, lastUsed, clear, cleared }: ClearControlProps) {
  const [days, setDays] = useState(DEFAULT_DAYS);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // When the list was read: the section remounts on Check again and reloads after a clear.
  const [readAt] = useState(() => Date.now());
  const cutoff = readAt - days * DAY_MS;
  const old = lastUsed.filter((used) => Date.parse(used) < cutoff).length;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setStatus(clearSummary(await clear(days), noun, days));
      setConfirming(false);
      cleared();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-2 border-t border-line-soft py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-meta text-fg-muted">Older than</span>
        <DaysStepper
          value={days}
          onChange={(next) => {
            setDays(next);
            setConfirming(false);
          }}
        />
        <span className="text-meta text-fg-muted">days</span>
        <Button
          variant="danger"
          icon="x"
          disabled={busy}
          onClick={() => {
            setStatus(null);
            if (old === 0) setStatus(`Nothing was older than ${days} ${days === 1 ? 'day' : 'days'}.`);
            else setConfirming(true);
          }}
        >
          {`Clear ${what} older than ${days} ${days === 1 ? 'day' : 'days'}`}
        </Button>
      </div>
      {confirming && (
        <div role="group" aria-label="Confirm clear" className="flex items-center gap-2">
          <span className="text-meta text-fg-strong">{confirmClear(old, noun, days)}</span>
          <Button variant="danger" icon={busy ? 'refresh' : 'check'} spinning={busy} disabled={busy} onClick={run}>
            {busy ? 'Removing…' : 'Remove'}
          </Button>
          <Button disabled={busy} onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </div>
      )}
      {status && (
        <p role="status" className="text-micro text-accent-300">
          {status}
        </p>
      )}
      {error && <InlineError title="That didn't work" message={error} onDismiss={() => setError(null)} />}
    </div>
  );
}

const loadWindows = () => sagelight.maintenance.finishedWindows();

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "Closed 2 windows." plus any that would not close, and why. */
function closeSummary({ closed, failed }: CloseWindowsResult): string {
  const done = closed.length === 0 ? 'Closed nothing.' : `Closed ${plural(closed.length, 'window', 'windows')}.`;
  return [done, ...failed.map(({ title, reason }) => `${title} stayed open: ${reason}`)].join(' ');
}

/** Tabs and Spaces open on finished work: each with Close, and Close all behind a confirm. */
function FinishedWindowsSection() {
  const fold = useFold();
  const { state, reload, retry } = useRemote(loadWindows);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const windows: readonly FinishedWindow[] = state.status === 'ready' ? state.value : [];

  const close = async (ids: readonly string[], key: string) => {
    setBusy(key);
    setError(null);
    setStatus(null);
    try {
      setStatus(closeSummary(await sagelight.maintenance.closeWindows({ ids })));
      setConfirming(false);
      reload();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section
      title="Finished work still open"
      collapsible={fold}
      actions={
        state.status === 'ready' && (
          <span className="text-micro text-fg-muted tabular-nums">{plural(windows.length, 'window', 'windows')}</span>
        )
      }
    >
      <p className="pt-2.5 text-micro text-fg-faint">
        Tabs and Spaces in Workspace, Herdr or iTerm on a ticket that is done, an item you parked, or one Intake no
        longer has. Closing one ends what runs in it.
      </p>
      {state.status === 'loading' && <p className="py-2.5 text-meta text-fg-faint">Looking for open windows…</p>}
      {state.status === 'error' && (
        <InlineError title="Couldn't list open windows" message={state.message} onRetry={retry} />
      )}
      {state.status === 'ready' && (
        <>
          {windows.length === 0 ? (
            <p className="py-2.5 text-meta text-fg-faint">Nothing finished is open.</p>
          ) : (
            <ul aria-label="Finished windows" className="divide-y divide-line-soft">
              {windows.map((window) => (
                <li key={window.id} aria-label={window.title} className="flex items-center gap-4 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-meta text-fg-strong">{window.title}</div>
                    <div className="truncate text-micro text-fg-faint">
                      {[window.itemTitle, window.reason, TERMINAL_APP_LABEL[window.app]].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <Button
                    icon={busy === window.id ? 'refresh' : 'x'}
                    spinning={busy === window.id}
                    disabled={busy !== null}
                    aria-label={`Close ${window.title}`}
                    onClick={() => void close([window.id], window.id)}
                  >
                    Close
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {windows.length > 0 && (
            <div className="grid gap-2 border-t border-line-soft py-2.5">
              {confirming ? (
                <div role="group" aria-label="Confirm close all" className="flex items-center gap-2">
                  <span className="text-meta text-fg-strong">
                    {`Close ${plural(windows.length, 'window', 'windows')} and end what runs in them?`}
                  </span>
                  <Button
                    variant="danger"
                    icon={busy === 'all' ? 'refresh' : 'check'}
                    spinning={busy === 'all'}
                    disabled={busy !== null}
                    onClick={() =>
                      void close(
                        windows.map((window) => window.id),
                        'all',
                      )
                    }
                  >
                    {busy === 'all' ? 'Closing…' : 'Close'}
                  </Button>
                  <Button disabled={busy !== null} onClick={() => setConfirming(false)}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <div>
                  <Button variant="danger" icon="x" disabled={busy !== null} onClick={() => setConfirming(true)}>
                    {`Close all ${windows.length}`}
                  </Button>
                </div>
              )}
            </div>
          )}
          {status && (
            <p role="status" className="py-1 text-micro text-accent-300">
              {status}
            </p>
          )}
          {error && <InlineError title="That didn't work" message={error} onDismiss={() => setError(null)} />}
        </>
      )}
    </Section>
  );
}

const loadWorktrees = () => sagelight.maintenance.worktrees();
const loadTemp = () => sagelight.maintenance.tempFiles();
const loadDocker = () => sagelight.maintenance.docker();

function WorktreesSection() {
  const fold = useFold();
  const { state, reload, retry } = useRemote(loadWorktrees);
  const clear = useCallback((olderThanDays: number) => sagelight.maintenance.clearWorktrees({ olderThanDays }), []);
  const report = state.status === 'ready' ? state.value : null;
  return (
    <Section
      title="Worktrees"
      collapsible={fold}
      actions={
        report && (
          <span data-testid="total" className="text-micro text-fg-muted tabular-nums">
            {`${report.worktrees.length} ${report.worktrees.length === 1 ? 'worktree' : 'worktrees'} · ${formatBytes(report.totalBytes)}`}
          </span>
        )
      }
    >
      <p className="pt-2.5 text-micro text-fg-faint">
        Linked worktrees under ~/git, and the ones Claude made in your repo folders: under .claude/worktrees, .worktrees
        or Claude’s temp folder, or on a worktree-agent- or claude/ branch. Clearing runs git worktree remove: git keeps
        any with changes, and every branch stays.
      </p>
      {state.status === 'loading' && <p className="py-2.5 text-meta text-fg-faint">Measuring worktrees…</p>}
      {state.status === 'error' && (
        <InlineError title="Couldn't list worktrees" message={state.message} onRetry={retry} />
      )}
      {report && (
        <>
          <Rows
            empty="No worktrees to clear."
            rows={report.worktrees.map((tree) => ({
              key: tree.path,
              lastUsed: tree.lastUsed,
              sizeBytes: tree.sizeBytes,
              main: tree.path,
              detail: `${tree.branch ?? 'detached'} · ${tree.repo}${tree.prunable ? ' · folder gone' : ''}`,
            }))}
          />
          <ClearControl
            noun={WORKTREE}
            what="worktrees"
            lastUsed={report.worktrees.map((tree) => tree.lastUsed)}
            clear={clear}
            cleared={reload}
          />
        </>
      )}
    </Section>
  );
}

function TempSection() {
  const fold = useFold();
  const { state, reload, retry } = useRemote(loadTemp);
  const clear = useCallback((olderThanDays: number) => sagelight.maintenance.clearTempFiles({ olderThanDays }), []);
  const report = state.status === 'ready' ? state.value : null;
  return (
    <Section
      title="Claude temp files"
      collapsible={fold}
      actions={
        report && (
          <span className="text-micro text-fg-muted tabular-nums">{`${report.entries.length} ${report.entries.length === 1 ? 'entry' : 'entries'} · ${formatBytes(report.totalBytes)}`}</span>
        )
      }
    >
      <p className="pt-2.5 text-micro text-fg-faint">
        {report?.folder
          ? `What Claude Code sessions left in ${report.folder}: one folder per session. A running session writes as it goes, so it is never old.`
          : 'Claude Code has no temp folder on this machine.'}
      </p>
      {state.status === 'loading' && <p className="py-2.5 text-meta text-fg-faint">Measuring temp files…</p>}
      {state.status === 'error' && (
        <InlineError title="Couldn't list temp files" message={state.message} onRetry={retry} />
      )}
      {report?.folder && (
        <>
          <Rows
            empty="Nothing in Claude's temp folder."
            rows={report.entries.map((entry) => ({
              key: entry.path,
              lastUsed: entry.lastUsed,
              sizeBytes: entry.sizeBytes,
              main: entry.path.slice(report.folder!.length + 1),
            }))}
          />
          <ClearControl
            noun={ENTRY}
            what="files"
            lastUsed={report.entries.map((entry) => entry.lastUsed)}
            clear={clear}
            cleared={reload}
          />
        </>
      )}
    </Section>
  );
}

function DockerSection() {
  const fold = useFold();
  const { state, reload, retry } = useRemote(loadDocker);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const prune = async () => {
    setBusy(true);
    setError(null);
    try {
      const { reclaimed } = await sagelight.maintenance.pruneDockerImages();
      setStatus(`Docker freed ${reclaimed}.`);
      setConfirming(false);
      reload();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };
  const report: DockerReport | null = state.status === 'ready' ? state.value : null;
  return (
    <Section title="Docker" collapsible={fold}>
      {state.status === 'loading' && <p className="py-2.5 text-meta text-fg-faint">Asking Docker…</p>}
      {state.status === 'error' && <InlineError title="Couldn't ask Docker" message={state.message} onRetry={retry} />}
      {report && !report.available && <p className="py-2.5 text-meta text-fg-muted">{report.reason}</p>}
      {report?.available && (
        <>
          <table className="w-full text-meta">
            <thead>
              <tr className="text-left text-micro text-fg-faint">
                <th className="py-2 font-normal">Type</th>
                <th className="py-2 font-normal">In use</th>
                <th className="py-2 font-normal">Size</th>
                <th className="py-2 font-normal">Reclaimable</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((row) => (
                <tr key={row.type} className="border-t border-line-soft">
                  <td className="py-1.5 text-fg-strong">{row.type}</td>
                  <td className="py-1.5 tabular-nums">{`${row.active} of ${row.total}`}</td>
                  <td className="py-1.5 tabular-nums">{row.size}</td>
                  <td className="py-1.5 tabular-nums">{row.reclaimable}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="grid gap-2 border-t border-line-soft py-2.5">
            <div className="flex items-center gap-2">
              <Button variant="danger" icon="x" disabled={busy} onClick={() => setConfirming(true)}>
                Remove unused images
              </Button>
              <span className="text-micro text-fg-faint">docker image prune --all: every image no container uses.</span>
            </div>
            {confirming && (
              <div role="group" aria-label="Confirm prune" className="flex items-center gap-2">
                <span className="text-meta text-fg-strong">
                  Remove every image no container uses? Docker downloads them again when needed.
                </span>
                <Button
                  variant="danger"
                  icon={busy ? 'refresh' : 'check'}
                  spinning={busy}
                  disabled={busy}
                  onClick={prune}
                >
                  {busy ? 'Removing…' : 'Remove'}
                </Button>
                <Button disabled={busy} onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
              </div>
            )}
            {status && (
              <p role="status" className="text-micro text-accent-300">
                {status}
              </p>
            )}
            {error && <InlineError title="That didn't work" message={error} onDismiss={() => setError(null)} />}
          </div>
        </>
      )}
    </Section>
  );
}
