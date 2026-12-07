import { ipcMain } from 'electron';
import { homedir } from 'node:os';
import { z } from 'zod';
import { HANDOFF_KINDS, type ItemId, type TerminalId, type TerminalSession } from '@shared/domain';
import { IPC } from '@shared/ipc';
import type { SessionManager } from '../infra/sessions/session-manager';
import type { TerminalWindow } from '../terminal-window';
import { broadcast } from './broadcast';

export interface TerminalsIpcDeps {
  sessions: SessionManager;
  window: TerminalWindow;
}

// The renderer is a trust boundary: parse what it sends before it reaches the session manager.
const size = { cols: z.number().int().positive(), rows: z.number().int().positive() };
const Profile = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('shell') }),
  z.object({
    kind: z.literal('claude'),
    prompt: z.string().optional(),
    agent: z.string().optional(),
    resumeSessionId: z.string().optional(),
  }),
  z.object({ kind: z.literal('custom'), label: z.string(), command: z.string().min(1), args: z.array(z.string()) }),
]);
const SpawnInput = z.object({ profile: Profile, cwd: z.string().min(1).optional(), ...size });
const ItemInput = z.object({ itemId: z.string().transform((id) => id as ItemId), ...size });
const HandoffInput = ItemInput.extend({ kind: z.enum(HANDOFF_KINDS) });
const Id = z.string().transform((id) => id as TerminalId);

/** Starts a session on an item in the terminal window, which loads first so the session's first output lands in it. */
async function inWindow(
  window: TerminalWindow,
  start: () => Promise<TerminalSession | null>,
): Promise<TerminalSession | null> {
  await window.ready();
  const session = await start();
  if (session) await window.reveal();
  return session;
}

export function registerTerminalsIpc({ sessions, window }: TerminalsIpcDeps): void {
  ipcMain.handle(IPC.terminals.spawn, (_event, input: unknown) => {
    const { cwd, ...spec } = SpawnInput.parse(input);
    return sessions.spawn({ ...spec, cwd: cwd ?? homedir() });
  });
  ipcMain.handle(IPC.terminals.pickUp, (_event, input: unknown) => {
    const parsed = ItemInput.parse(input);
    return inWindow(window, () => sessions.pickUp(parsed));
  });
  ipcMain.handle(IPC.terminals.handoff, (_event, input: unknown) => {
    const parsed = HandoffInput.parse(input);
    return inWindow(window, () => sessions.handoff(parsed));
  });
  ipcMain.handle(IPC.terminals.list, () => sessions.list());
  ipcMain.on(IPC.terminals.write, (_event, id: unknown, data: unknown) => {
    if (typeof data === 'string') sessions.write(Id.parse(id), data);
  });
  ipcMain.on(IPC.terminals.resize, (_event, id: unknown, cols: unknown, rows: unknown) => {
    const parsed = z.object(size).safeParse({ cols, rows });
    if (parsed.success) sessions.resize(Id.parse(id), parsed.data.cols, parsed.data.rows);
  });
  ipcMain.handle(IPC.terminals.kill, (_event, id: unknown) => sessions.kill(Id.parse(id)));
  ipcMain.handle(IPC.terminals.showWindow, () => window.reveal());
  ipcMain.handle(IPC.terminals.windowState, () => window.state());
  sessions.onEvent((event) => broadcast(IPC.terminals.event, event));
}

/** Runs when the owner clicks a session's notification: show the terminal window on that session. */
export async function focusSession(window: TerminalWindow, id: TerminalId): Promise<void> {
  await window.reveal();
  broadcast(IPC.terminals.event, { type: 'focus', id });
}
