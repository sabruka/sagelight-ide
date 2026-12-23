// Claude Code tells Sagelight what it is doing through hooks: each session the Workspace or iTerm opens starts with
// `--settings` adding a command per state-changing event, which appends the event's JSON to that session's events file.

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

/** Where a hook event leaves Claude's prompt: turn over (ready for a message), mid-turn (busy), or session ended. */
export type PromptState = 'ready' | 'busy' | 'ended';

/**
 * What each event says of Claude's prompt. A Notification says nothing: Claude sends one for a permission prompt
 * mid-turn, and again once its prompt has sat idle a while.
 */
const PROMPTS = {
  SessionStart: 'ready',
  Stop: 'ready',
  UserPromptSubmit: 'busy',
  PreToolUse: 'busy',
  SessionEnd: 'ended',
} as const satisfies Record<string, PromptState>;

/** Where Claude's prompt is after a hook event; null for events that say nothing of it. */
export const promptAfter = (event: string): PromptState | null =>
  Object.hasOwn(PROMPTS, event) ? PROMPTS[event as keyof typeof PROMPTS] : null;

/** How long after a message is typed its Enter follows, so Claude reads a keypress rather than the end of a paste. */
export const SUBMIT_DELAY_MS = 150;

/** Every event the hooks report: those in STATES, then those in PROMPTS alone. */
const EVENTS = [...new Set([...Object.keys(STATES), ...Object.keys(PROMPTS)])];

/** The `--settings` JSON: every event in EVENTS appends its stdin JSON, then a newline, to `eventsFile`. */
export function hookSettings(eventsFile: string): string {
  const command = `{ cat; echo; } >> ${posixQuote(eventsFile)}`;
  const hooks = Object.fromEntries(EVENTS.map((event) => [event, [{ hooks: [{ type: 'command', command }] }]]));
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
