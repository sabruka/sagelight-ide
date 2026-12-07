// The renderer's view of sessions, shared by the terminal panel and the sessions list.

import { useSyncExternalStore } from 'react';
import type { PastSession, TerminalEvent, TerminalId, TerminalProfile, TerminalSession } from '@shared/domain';
import { sagelight } from '../../api';
import { dispose, lastSize, writeTo } from './xterms';

export interface SessionsState {
  live: readonly TerminalSession[];
  past: readonly PastSession[];
  selected: TerminalId | null;
  error: string | null;
}

let state: SessionsState = { live: [], past: [], selected: null, error: null };
const listeners = new Set<() => void>();

function set(patch: Partial<SessionsState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

/** Adds the session if it is new. Both the spawn reply and the `created` event call this. */
function add(session: TerminalSession): void {
  if (!state.live.some((live) => live.id === session.id)) set({ live: [...state.live, session] });
}

function patchSession(id: TerminalId, patch: Partial<TerminalSession>): void {
  set({ live: state.live.map((session) => (session.id === id ? { ...session, ...patch } : session)) });
}

async function refreshPast(): Promise<void> {
  set({ past: await sagelight.terminals.listPast() });
}

/** Runs an action, showing its error in the panel instead of losing it. */
async function attempt<T>(action: () => Promise<T>): Promise<T | undefined> {
  try {
    set({ error: null });
    return await action();
  } catch (error) {
    set({
      error:
        error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': /, '') : String(error),
    });
    return undefined;
  }
}

function onEvent(event: TerminalEvent): void {
  switch (event.type) {
    case 'created':
      add(event.session);
      set({ selected: event.session.id });
      return;
    case 'data':
      writeTo(event.id, event.data);
      return;
    case 'status':
      patchSession(event.id, { status: event.status, claudeSessionId: event.claudeSessionId });
      return;
    case 'exit':
      writeTo(event.id, `\r\n[process exited with code ${event.exitCode}]\r\n`);
      void refreshPast();
      return;
    case 'focus':
      set({ selected: event.id });
      return;
  }
}

let started = false;
function start(): void {
  if (started) return;
  started = true;
  sagelight.terminals.onEvent(onEvent);
  void sagelight.terminals.list().then((sessions) => sessions.forEach(add));
  void refreshPast();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSessions(): SessionsState {
  start();
  return useSyncExternalStore(subscribe, () => state);
}

export const sessions = {
  select(id: TerminalId): void {
    set({ selected: id });
  },

  async spawn(profile: TerminalProfile, cwd?: string): Promise<void> {
    const session = await attempt(() => sagelight.terminals.spawn({ profile, cwd, ...lastSize }));
    if (session) {
      add(session);
      set({ selected: session.id });
    }
  },

  async resume(claudeSessionId: string): Promise<void> {
    const session = await attempt(() => sagelight.terminals.resume({ claudeSessionId, ...lastSize }));
    if (session) {
      add(session);
      set({ selected: session.id });
      void refreshPast();
    }
  },

  /** Closing a tab kills its session. */
  async close(id: TerminalId): Promise<void> {
    await attempt(() => sagelight.terminals.kill(id));
    const index = state.live.findIndex((session) => session.id === id);
    const live = state.live.filter((session) => session.id !== id);
    const selected = state.selected === id ? (live[Math.min(index, live.length - 1)]?.id ?? null) : state.selected;
    dispose(id);
    set({ live, selected });
    void refreshPast();
  },

  /** Runs an action from a menu, reporting its error in the panel. */
  attempt,
};
