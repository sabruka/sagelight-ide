// The native Workspace: Spaces of terminals, each Space one Start's Claude in its folder, plus shells the owner opens
// beside it. Terminals live as long as the app; each Space's folder and Claude session id are remembered, so after a
// restart Resume reopens the conversation with `claude --resume` where it was.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { AgentState, WorkspaceSnapshot, WorkspaceSpace } from '@shared/domain';
import { agentStateFor, claudeArgv, hookSettings } from './claude-hooks';

export interface Pty {
  onData(listener: (data: string) => void): void;
  onExit(listener: (code: number) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

export type PtySpawn = (options: {
  argv: readonly string[];
  cwd: string;
  env: Record<string, string>;
  cols: number;
  rows: number;
}) => Pty;

const storedSchema = z.object({ id: z.string(), name: z.string(), folder: z.string(), sessionId: z.string() });
export type StoredSpace = z.infer<typeof storedSchema>;

export interface SpaceStore {
  load(): StoredSpace[];
  save(spaces: readonly StoredSpace[]): void;
}

export class InMemorySpaceStore implements SpaceStore {
  private spaces: StoredSpace[] = [];
  load = () => structuredClone(this.spaces);
  save = (spaces: readonly StoredSpace[]) => {
    this.spaces = structuredClone([...spaces]);
  };
}

/** `workspace.json` in the profile. A missing or broken file is an empty Workspace. */
export class JsonSpaceStore implements SpaceStore {
  constructor(private readonly file: string) {}
  load(): StoredSpace[] {
    try {
      return z.array(storedSchema).parse(JSON.parse(readFileSync(this.file, 'utf8')));
    } catch {
      return [];
    }
  }
  save(spaces: readonly StoredSpace[]): void {
    writeFileSync(this.file, JSON.stringify(spaces, null, 2));
  }
}

export interface WorkspaceDeps {
  spawn: PtySpawn;
  store: SpaceStore;
  /** Where each Claude's hooks append their events, one `<terminal id>.jsonl` per terminal. */
  eventsDir: string;
  newId: () => string;
  /** The environment terminals start with. */
  env: () => Record<string, string>;
  /** The owner's login shell, for + Terminal. */
  shell: string;
  /** Claude, for resuming a Space remembered from an earlier run. */
  claudeBinary?: string;
  changed: (snapshot: WorkspaceSnapshot) => void;
  output: (terminalId: string, data: string) => void;
}

/** Enough to redraw a terminal the owner comes back to. */
const SCROLLBACK_CHARS = 512 * 1024;
const COLS = 120;
const ROWS = 32;

interface Terminal {
  id: string;
  kind: 'claude' | 'shell';
  title: string;
  pty: Pty;
  alive: boolean;
  scrollback: string;
}

interface Space {
  id: string;
  name: string;
  folder: string;
  sessionId: string;
  /** The argv Start gave, kept for its binary. */
  binary: string;
  agent: AgentState;
  terminals: Terminal[];
  shells: number;
}

export class Workspace {
  private readonly spaces: Space[];
  private disposed = false;

  constructor(private readonly deps: WorkspaceDeps) {
    this.spaces = deps.store.load().map((stored) => ({
      ...stored,
      binary: deps.claudeBinary ?? 'claude',
      agent: 'ended',
      terminals: [],
      shells: 0,
    }));
  }

  snapshot(): WorkspaceSnapshot {
    return {
      spaces: this.spaces.map((space): WorkspaceSpace => ({
        id: space.id,
        name: space.name,
        folder: space.folder,
        agent: space.agent,
        resumable: true,
        tabs: space.terminals.map(({ id, kind, title, alive }) => ({ id, kind, title, alive })),
      })),
    };
  }

  /** Opens Start's Claude in a new Space. Returns the Space's id. */
  openClaude(launch: { title: string; folder: string; argv: readonly string[] }): string {
    const space: Space = {
      id: this.deps.newId(),
      name: launch.title,
      folder: launch.folder,
      sessionId: this.deps.newId(),
      binary: launch.argv[0] ?? 'claude',
      agent: 'working',
      terminals: [],
      shells: 0,
    };
    this.spaces.push(space);
    this.startClaude(space, (settings) => claudeArgv(launch.argv, { start: space.sessionId }, settings));
    this.save();
    this.emit();
    return space.id;
  }

  /** Reopens the Space's Claude on its conversation, unless it still runs. */
  resume(spaceId: string): void {
    const space = this.space(spaceId);
    if (this.claudeOf(space)?.alive) return;
    space.terminals = space.terminals.filter((terminal) => terminal.kind !== 'claude');
    space.agent = 'idle';
    this.startClaude(space, (settings) => claudeArgv([space.binary], { resume: space.sessionId }, settings), 'lead');
    this.emit();
  }

  /** Opens the owner's shell in the Space's folder. Returns the terminal's id. */
  addShell(spaceId: string): string {
    const space = this.space(spaceId);
    space.shells += 1;
    const terminal = this.start(space, 'shell', `Terminal ${space.shells}`, [this.deps.shell]);
    space.terminals.push(terminal);
    this.emit();
    return terminal.id;
  }

  write(terminalId: string, data: string): void {
    this.terminal(terminalId)?.pty.write(data);
  }

  resize(terminalId: string, cols: number, rows: number): void {
    const terminal = this.terminal(terminalId);
    if (terminal?.alive) terminal.pty.resize(cols, rows);
  }

  /** What the terminal printed so far, to redraw it. */
  attach(terminalId: string): string {
    return this.terminal(terminalId)?.scrollback ?? '';
  }

  closeTab(terminalId: string): void {
    const space = this.spaces.find((candidate) => candidate.terminals.some((terminal) => terminal.id === terminalId));
    if (!space) return;
    const terminal = space.terminals.find((candidate) => candidate.id === terminalId)!;
    space.terminals = space.terminals.filter((candidate) => candidate !== terminal);
    if (terminal.alive) terminal.pty.kill();
    if (terminal.kind === 'claude') space.agent = 'ended';
    this.emit();
  }

  /** Ends everything in the Space and forgets it. */
  closeSpace(spaceId: string): void {
    const space = this.space(spaceId);
    this.spaces.splice(this.spaces.indexOf(space), 1);
    for (const terminal of space.terminals) if (terminal.alive) terminal.pty.kill();
    this.save();
    this.emit();
  }

  /** A hook event from a Claude terminal: moves its Space's agent to the state the event means. */
  hookEvent(terminalId: string, payload: { hook_event_name?: unknown }): void {
    const space = this.spaces.find((candidate) => this.claudeOf(candidate)?.id === terminalId);
    const state = typeof payload.hook_event_name === 'string' ? agentStateFor(payload.hook_event_name) : null;
    if (!space || !state || !this.claudeOf(space)?.alive) return;
    space.agent = state;
    this.emit();
  }

  has(spaceId: string): boolean {
    return this.spaces.some((space) => space.id === spaceId);
  }

  isRunning(spaceId: string): boolean {
    const space = this.spaces.find((candidate) => candidate.id === spaceId);
    return space ? (this.claudeOf(space)?.alive ?? false) : false;
  }

  /** Ends every terminal; the Spaces stay remembered. */
  dispose(): void {
    this.disposed = true;
    for (const space of this.spaces) for (const terminal of space.terminals) if (terminal.alive) terminal.pty.kill();
  }

  private startClaude(space: Space, argv: (settings: string) => string[], place: 'lead' | 'end' = 'end'): void {
    const id = this.deps.newId();
    const settings = hookSettings(join(this.deps.eventsDir, `${id}.jsonl`));
    const terminal = this.start(space, 'claude', 'Claude', argv(settings), id);
    // Claude leads the Space's tabs.
    if (place === 'lead') space.terminals.unshift(terminal);
    else space.terminals.push(terminal);
  }

  private start(space: Space, kind: Terminal['kind'], title: string, argv: string[], id = this.deps.newId()): Terminal {
    const pty = this.deps.spawn({ argv, cwd: space.folder, env: this.deps.env(), cols: COLS, rows: ROWS });
    const terminal: Terminal = { id, kind, title, pty, alive: true, scrollback: '' };
    pty.onData((data) => {
      terminal.scrollback = (terminal.scrollback + data).slice(-SCROLLBACK_CHARS);
      this.deps.output(id, data);
    });
    pty.onExit(() => {
      terminal.alive = false;
      if (kind === 'claude' && this.claudeOf(space) === terminal) space.agent = 'ended';
      if (!this.disposed) this.emit();
    });
    return terminal;
  }

  private claudeOf(space: Space): Terminal | undefined {
    return space.terminals.find((terminal) => terminal.kind === 'claude');
  }

  private space(spaceId: string): Space {
    const space = this.spaces.find((candidate) => candidate.id === spaceId);
    if (!space) throw new Error('That Space is gone.');
    return space;
  }

  private terminal(terminalId: string): Terminal | undefined {
    for (const space of this.spaces) {
      const found = space.terminals.find((terminal) => terminal.id === terminalId);
      if (found) return found;
    }
    return undefined;
  }

  private save(): void {
    this.deps.store.save(this.spaces.map(({ id, name, folder, sessionId }) => ({ id, name, folder, sessionId })));
  }

  private emit(): void {
    this.deps.changed(this.snapshot());
  }
}
