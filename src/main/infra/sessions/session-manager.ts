import type {
  HandoffKind,
  IsoDate,
  ItemId,
  PastSession,
  SessionStatus,
  TerminalEvent,
  TerminalId,
  TerminalProfile,
  TerminalSession,
} from '@shared/domain';
import type { SpawnSpec, TerminalHost } from '../../domain/ports';
import { CLAUDE_FLAGS } from '../handoff/claude-flags';
import type { ItemLauncher, ItemPurpose } from '../handoff/item-launcher';
import type { PtyHost, PtyProcess } from '../pty/node-pty-host';
import { planLaunch, titleFor, type LaunchContext } from './launch';
import type { PastSessionsStore } from './past-sessions';
import { IDLE, nextStatus, type HookEvent } from './status';

/** Everything needed to start one session. */
interface StartRequest {
  title: string;
  profile: TerminalProfile;
  cwd: string;
  cols: number;
  rows: number;
  itemId: ItemId | null;
  handoff: HandoffKind | null;
  claudeArgs: readonly string[];
}

interface Entry {
  session: TerminalSession;
  pty: PtyProcess;
  /** Resolves once the process has exited. */
  exited: Promise<void>;
  alive: boolean;
}

export interface SessionManagerDeps {
  pty: PtyHost;
  launch: LaunchContext;
  items: Pick<ItemLauncher, 'prepare'>;
  past: Pick<PastSessionsStore, 'list' | 'get' | 'record'>;
  /** Drops a finished session's hook events file. */
  forgetEvents: (id: TerminalId) => void;
  exists: (path: string) => boolean;
  newId: () => TerminalId;
  now: () => Date;
}

const KILL_GRACE_MS = 3000;

const sameStatus = (a: SessionStatus, b: SessionStatus): boolean => JSON.stringify(a) === JSON.stringify(b);

/** A Claude session waits for input until it has a prompt; everything else starts working. */
const initialStatus = (profile: TerminalProfile): SessionStatus =>
  profile.kind === 'claude' && !profile.prompt ? IDLE : { state: 'working' };

/** Owns every live session: its pty, its status (driven by Claude hooks), and what happens when it ends. */
export class SessionManager implements TerminalHost {
  private readonly sessions = new Map<TerminalId, Entry>();
  private readonly listeners = new Set<(event: TerminalEvent) => void>();

  constructor(private readonly deps: SessionManagerDeps) {}

  spawn(spec: SpawnSpec): TerminalSession {
    return this.start(this.deps.newId(), {
      ...spec,
      title: titleFor(spec.profile, this.deps.launch),
      itemId: null,
      handoff: null,
      claudeArgs: [],
    });
  }

  /** Runs the owner's pick-up skill on a Jira ticket. Null when the owner cancels the folder picker. */
  async pickUp(input: { itemId: ItemId; cols: number; rows: number }): Promise<TerminalSession | null> {
    return this.startOnItem(input, 'pick-up');
  }

  /** Null when the owner cancels the folder picker. */
  async handoff(input: {
    itemId: ItemId;
    kind: HandoffKind;
    cols: number;
    rows: number;
  }): Promise<TerminalSession | null> {
    return this.startOnItem(input, input.kind);
  }

  /**
   * Resumes a past Claude session in its original folder. Returns the live session if it is already running.
   * Nothing calls this or listPast for now: the past sessions list left with the sidebar.
   */
  resume(input: { claudeSessionId: string; cols: number; rows: number }): TerminalSession {
    const live = this.list().find((session) => session.claudeSessionId === input.claudeSessionId);
    if (live) return live;
    const past = this.deps.past.get(input.claudeSessionId);
    if (!past) throw new Error(`no past session ${input.claudeSessionId}`);
    if (!this.deps.exists(past.cwd)) throw new Error(`the session's folder is gone: ${past.cwd}`);
    return this.start(this.deps.newId(), {
      title: past.title,
      profile: { kind: 'claude', resumeSessionId: past.claudeSessionId },
      cwd: past.cwd,
      cols: input.cols,
      rows: input.rows,
      itemId: past.itemId,
      handoff: past.handoff,
      claudeArgs: past.itemId === null ? [] : CLAUDE_FLAGS[past.handoff ?? 'pick-up'],
    });
  }

  list(): readonly TerminalSession[] {
    return [...this.sessions.values()].map((entry) => entry.session);
  }

  /** Newest first, leaving out sessions that are live again or whose folder is gone. */
  listPast(): readonly PastSession[] {
    const live = new Set(this.list().map((session) => session.claudeSessionId));
    return this.deps.past.list().filter((past) => !live.has(past.claudeSessionId) && this.deps.exists(past.cwd));
  }

  write(id: TerminalId, data: string): void {
    const entry = this.sessions.get(id);
    if (entry?.alive) entry.pty.write(data);
  }

  resize(id: TerminalId, cols: number, rows: number): void {
    const entry = this.sessions.get(id);
    if (entry?.alive) entry.pty.resize(cols, rows);
  }

  /** Closes the session: stops its process and forgets it. */
  async kill(id: TerminalId): Promise<void> {
    const entry = this.sessions.get(id);
    if (!entry) return;
    if (entry.alive) {
      entry.pty.kill();
      await Promise.race([entry.exited, new Promise((resolve) => setTimeout(resolve, KILL_GRACE_MS))]);
    }
    this.sessions.delete(id);
    this.deps.forgetEvents(id);
    this.emit({ type: 'closed', id });
  }

  /** On quit. */
  killAll(): void {
    for (const entry of this.sessions.values()) {
      if (!entry.alive) continue;
      this.recordPast(entry);
      entry.pty.kill();
    }
  }

  onEvent(listener: (event: TerminalEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Applies one Claude hook event to the session that produced it. */
  applyHookEvent(id: TerminalId, event: HookEvent): void {
    const entry = this.sessions.get(id);
    if (!entry?.alive) return;
    this.update(entry, nextStatus(entry.session.status, event), event.claudeSessionId);
  }

  private async startOnItem(
    input: { itemId: ItemId; cols: number; rows: number },
    purpose: ItemPurpose,
  ): Promise<TerminalSession | null> {
    const id = this.deps.newId();
    const launch = await this.deps.items.prepare(id, input.itemId, purpose);
    if (!launch) return null;
    return this.start(id, {
      ...launch,
      profile: { kind: 'claude', prompt: launch.prompt },
      cols: input.cols,
      rows: input.rows,
    });
  }

  private start(id: TerminalId, request: StartRequest): TerminalSession {
    const { profile, cwd, cols, rows } = request;
    const pty = this.deps.pty.spawn(
      planLaunch({ id, profile, cwd, cols, rows, claudeArgs: request.claudeArgs }, this.deps.launch),
    );
    const session: TerminalSession = {
      id,
      title: request.title,
      profile,
      cwd,
      status: initialStatus(profile),
      startedAt: this.deps.now().toISOString() as IsoDate,
      itemId: request.itemId,
      handoff: request.handoff,
      claudeSessionId: profile.kind === 'claude' ? (profile.resumeSessionId ?? null) : null,
    };
    let markExited = (): void => {};
    const exited = new Promise<void>((resolve) => (markExited = resolve));
    const entry: Entry = { session, pty, exited, alive: true };
    this.sessions.set(id, entry);
    this.emit({ type: 'created', session });

    pty.onData((data) => this.emit({ type: 'data', id, data }));
    pty.onExit((exitCode) => {
      entry.alive = false;
      this.recordPast(entry); // before the exit lands, so the past session keeps its last real status
      this.update(entry, nextStatus(entry.session.status, { event: 'exit', exitCode }), null);
      this.emit({ type: 'exit', id, exitCode });
      markExited();
    });
    return session;
  }

  private update(entry: Entry, status: SessionStatus, claudeSessionId: string | null): void {
    const session = entry.session;
    const nextId = claudeSessionId ?? session.claudeSessionId;
    if (sameStatus(status, session.status) && nextId === session.claudeSessionId) return;
    entry.session = { ...session, status, claudeSessionId: nextId };
    this.emit({ type: 'status', id: session.id, status, claudeSessionId: nextId });
  }

  private recordPast({ session }: Entry): void {
    if (session.profile.kind !== 'claude' || session.claudeSessionId === null) return;
    this.deps.past.record({
      claudeSessionId: session.claudeSessionId,
      title: session.title,
      cwd: session.cwd,
      itemId: session.itemId,
      handoff: session.handoff,
      endedAt: this.deps.now().toISOString() as IsoDate,
      lastStatus: session.status,
    });
  }

  private emit(event: TerminalEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
