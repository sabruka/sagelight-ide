import { BrowserWindow, ipcMain } from 'electron';
import { homedir } from 'node:os';
import { z } from 'zod';
import { HANDOFF_KINDS, type ItemId, type TerminalId } from '@shared/domain';
import { IPC } from '@shared/ipc';
import type { SessionManager } from '../infra/sessions/session-manager';
import { isBackground } from '../platform/desktop';
import { broadcast } from './broadcast';

export interface TerminalsIpcDeps {
  sessions: SessionManager;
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
const ResumeInput = z.object({ claudeSessionId: z.string().min(1), ...size });
const Id = z.string().transform((id) => id as TerminalId);

export function registerTerminalsIpc({ sessions }: TerminalsIpcDeps): void {
  ipcMain.handle(IPC.terminals.spawn, (_event, input: unknown) => {
    const { cwd, ...spec } = SpawnInput.parse(input);
    return sessions.spawn({ ...spec, cwd: cwd ?? homedir() });
  });
  ipcMain.handle(IPC.terminals.openItemInClaude, (_event, input: unknown) =>
    sessions.openItemInClaude(ItemInput.parse(input)),
  );
  ipcMain.handle(IPC.terminals.handoff, (_event, input: unknown) => sessions.handoff(HandoffInput.parse(input)));
  ipcMain.handle(IPC.terminals.resume, (_event, input: unknown) => sessions.resume(ResumeInput.parse(input)));
  ipcMain.handle(IPC.terminals.list, () => sessions.list());
  ipcMain.handle(IPC.terminals.listPast, () => sessions.listPast());
  ipcMain.on(IPC.terminals.write, (_event, id: unknown, data: unknown) => {
    if (typeof data === 'string') sessions.write(Id.parse(id), data);
  });
  ipcMain.on(IPC.terminals.resize, (_event, id: unknown, cols: unknown, rows: unknown) => {
    const parsed = z.object(size).safeParse({ cols, rows });
    if (parsed.success) sessions.resize(Id.parse(id), parsed.data.cols, parsed.data.rows);
  });
  ipcMain.handle(IPC.terminals.kill, (_event, id: unknown) => sessions.kill(Id.parse(id)));
  sessions.onEvent((event) => broadcast(IPC.terminals.event, event));
}

/** Runs when the owner clicks a session's notification: bring the window forward and show that session. */
export function focusSession(id: TerminalId): void {
  const win = BrowserWindow.getAllWindows()[0];
  if (win && !isBackground()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  broadcast(IPC.terminals.event, { type: 'focus', id });
}
