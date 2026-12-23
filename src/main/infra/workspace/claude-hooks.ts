// Claude Code tells the Workspace what it is doing through hooks: each session starts with `--settings` adding a
// command per state-changing event, which appends the event's JSON to that terminal's events file.

import type { AgentState } from '@shared/domain';

const posixQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

/** The hook events that change what the Workspace shows, and what each means. */
const STATES = {
  SessionStart: 'idle',
  UserPromptSubmit: 'working',
  PreToolUse: 'working',
  Notification: 'waiting',
  Stop: 'done',
} as const satisfies Record<string, AgentState>;

/** The state a hook event moves the agent to; null for events that change nothing shown. */
export const agentStateFor = (event: string): AgentState | null =>
  Object.hasOwn(STATES, event) ? STATES[event as keyof typeof STATES] : null;

/**
 * Whether an event leaves Claude at its prompt with its turn over (true) or mid-turn (false). A Notification says
 * neither: Claude sends one for a permission prompt mid-turn, and again once its prompt has sat idle a while.
 */
const TURN_OVER = {
  SessionStart: true,
  Stop: true,
  UserPromptSubmit: false,
  PreToolUse: false,
} as const satisfies Partial<Record<keyof typeof STATES, boolean>>;

/** Whether Claude's turn is over after a hook event; null for events that say nothing of it. */
export const turnOverAfter = (event: string): boolean | null =>
  Object.hasOwn(TURN_OVER, event) ? TURN_OVER[event as keyof typeof TURN_OVER] : null;

/** The `--settings` JSON: every event in STATES appends its stdin JSON, then a newline, to `eventsFile`. */
export function hookSettings(eventsFile: string): string {
  const command = `{ cat; echo; } >> ${posixQuote(eventsFile)}`;
  const hooks = Object.fromEntries(
    Object.keys(STATES).map((event) => [event, [{ hooks: [{ type: 'command', command }] }]]),
  );
  return JSON.stringify({ hooks });
}

/**
 * Start's argv (`claude -- <prompt>`) with the session pinned and the hooks added: `start` names a new session's id,
 * `resume` reopens one and drops the old prompt, sending `prompt` instead when given.
 */
export function claudeArgv(
  argv: readonly string[],
  session: { start: string } | { resume: string; prompt?: string },
  settings: string,
): string[] {
  const [binary, ...rest] = argv;
  if ('resume' in session) {
    const prompt = session.prompt ? ['--', session.prompt] : [];
    return [binary!, '--resume', session.resume, '--settings', settings, ...prompt];
  }
  return [binary!, '--session-id', session.start, '--settings', settings, ...rest];
}
