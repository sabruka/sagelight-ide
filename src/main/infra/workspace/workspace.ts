// The native Workspace: Spaces of terminals, each Space one Start's Claude in its folder, plus shells the owner opens
// beside it. Terminals live as long as the app; each Space's folder, Claude session id and last agent state are
// remembered, so after a restart Sagelight reopens every conversation that was still going with `claude --resume`, and
// one cut off mid-work is told "Please continue.".

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { AgentState, ItemId, WorkspaceSnapshot, WorkspaceSpace } from '@shared/domain';
import { agentStateFor, claudeArgv, hookSettings, turnOverAfter } from './claude-hooks';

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

const storedSchema = z.object({
  id: z.string(),
  name: z.string(),
  folder: z.string(),
  sessionId: z.string(),
  /** Its Claude's state when last seen; `ended` once it exits or its tab closes. Absent in files from before. */
  agent: z.enum(['idle', 'working', 'waiting', 'done', 'ended']).optional(),
  /** The item Start opened it for. Absent in files from before. */
  itemId: z
    .string()
    .transform((id) => id as ItemId)
    .optional(),
});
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
  /** The item a Space was launched for, by the launch records: for Spaces saved before they named their item. */
  itemOf?: (spaceId: string) => ItemId | undefined;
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
  itemId?: ItemId;
  /** The argv Start gave, kept for its binary. */
  binary: string;
  agent: AgentState;
  /**
   * Its running Claude sits at its prompt with its turn over, so a message typed there goes to it: it started or
   * stopped since it last took a prompt or ran a tool. `agent` can't say, since Waiting covers a permission prompt.
   */
  ready: boolean;
  /** The state remembered from the last run, until its Claude is reopened. */
  remembered: AgentState | undefined;
  terminals: Terminal[];
  shells: number;
}

/** What a Claude cut off mid-work is told when Sagelight reopens it. */
export const CONTINUE_PROMPT = 'Please continue.';

/** How long after a message is typed its Enter follows, so Claude reads a keypress rather than the end of a paste. */
export const SUBMIT_DELAY_MS = 150;

export class Workspace {
  private readonly spaces: Space[];
  private disposed = false;

  constructor(private readonly deps: WorkspaceDeps) {
    this.spaces = deps.store.load().map(({ agent, ...stored }) => ({
      ...stored,
      itemId: stored.itemId ?? deps.itemOf?.(stored.id),
      binary: deps.claudeBinary ?? 'claude',
      agent: 'ended',
      ready: false,
      remembered: agent,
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
        itemId: space.itemId,
      })),
    };
  }

  /** Opens Start's Claude in a new Space, for the item when given. Returns the Space's id. */
  openClaude(launch: { itemId?: ItemId; title: string; folder: string; argv: readonly string[] }): string {
    const space: Space = {
      id: this.deps.newId(),
      name: launch.title,
      folder: launch.folder,
      sessionId: this.deps.newId(),
      itemId: launch.itemId,
      binary: launch.argv[0] ?? 'claude',
      agent: 'working',
      ready: false,
      remembered: undefined,
      terminals: [],
      shells: 0,
    };
    this.spaces.push(space);
    this.startClaude(space, (settings) => claudeArgv(launch.argv, { start: space.sessionId }, settings));
    this.save();
    this.emit();
    return space.id;
  }

  /** Reopens the Space's Claude on its conversation, unless it still runs, sending `prompt` when given. */
  resume(spaceId: string, prompt?: string): void {
    const space = this.space(spaceId);
    if (this.claudeOf(space)?.alive) return;
    space.terminals = space.terminals.filter((terminal) => terminal.kind !== 'claude');
    space.agent = prompt ? 'working' : 'idle';
    space.ready = false;
    space.remembered = undefined;
    const session = { resume: space.sessionId, ...(prompt ? { prompt } : {}) };
    this.startClaude(space, (settings) => claudeArgv([space.binary], session, settings), 'lead');
    this.save();
    this.emit();
  }

  /**
   * Sends `prompt` (one line) to the Space's Claude as the owner's next message. An ended Claude reopens its
   * conversation with it. A running one has it typed at its prompt, then Enter, but only while its turn is over:
   * mid-turn, a permission prompt could take the Enter, so it throws instead. Anything the owner left typed at the
   * prompt goes with it.
   */
  send(spaceId: string, prompt: string): void {
    const space = this.space(spaceId);
    const claude = this.claudeOf(space);
    if (!claude?.alive) {
      this.resume(spaceId, prompt);
      return;
    }
    if (!space.ready)
      throw new Error(`Claude in ${space.name} is busy, so nothing was sent. Try again once it's done.`);
    space.ready = false;
    claude.pty.write(prompt);
    setTimeout(() => {
      if (claude.alive && !this.disposed) claude.pty.write('\r');
    }, SUBMIT_DELAY_MS);
  }

  /**
   * On launch: reopens every Space whose Claude was still going when the app last stopped, quit or crash alike. One
   * that was working is told "Please continue."; one idle, done or waiting on the owner just reopens. Returns how many.
   */
  resumeInterrupted(): number {
    const interrupted = this.spaces.filter((space) => space.remembered && space.remembered !== 'ended');
    for (const space of interrupted) {
      this.resume(space.id, space.remembered === 'working' ? CONTINUE_PROMPT : undefined);
    }
    return interrupted.length;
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
    if (terminal.kind === 'claude') {
      space.agent = 'ended';
      this.save();
    }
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

  /** A hook event from a Claude terminal: notes whether its turn is over, and moves its Space's agent to the state the event means. */
  hookEvent(terminalId: string, payload: { hook_event_name?: unknown }): void {
    const space = this.spaces.find((candidate) => this.claudeOf(candidate)?.id === terminalId);
    const event = typeof payload.hook_event_name === 'string' ? payload.hook_event_name : '';
    if (!space || !this.claudeOf(space)?.alive) return;
    space.ready = turnOverAfter(event) ?? space.ready;
    const state = agentStateFor(event);
    if (!state || space.agent === state) return;
    space.agent = state;
    this.save();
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
      // Quitting the app ends every terminal too, but that is not the owner ending Claude: keep what was remembered.
      if (this.disposed) return;
      if (kind === 'claude' && this.claudeOf(space) === terminal) {
        space.agent = 'ended';
        this.save();
      }
      this.emit();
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
    if (this.disposed) return;
    this.deps.store.save(
      this.spaces.map((space) => {
        const agent = this.claudeOf(space) ? space.agent : (space.remembered ?? 'ended');
        const { id, name, folder, sessionId, itemId } = space;
        return { id, name, folder, sessionId, agent, itemId };
      }),
    );
  }

  private emit(): void {
    this.deps.changed(this.snapshot());
  }
}
