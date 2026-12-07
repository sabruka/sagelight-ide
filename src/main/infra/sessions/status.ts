import { STATUS_LINE_PREFIXES, type SessionStatus, type StatusLinePrefix } from '@shared/domain';

/** One Claude Code hook firing, as the bundled hook script records it (see resources/hooks/record-event.mjs). */
export type HookEvent =
  | { event: 'UserPromptSubmit' | 'PreToolUse'; claudeSessionId: string | null }
  | { event: 'Notification'; claudeSessionId: string | null; message: string }
  | { event: 'Stop'; claudeSessionId: string | null; lastAssistantText: string | null };

export type StatusInput = HookEvent | { event: 'exit'; exitCode: number };

/** A Claude session waiting for input: either fresh with no prompt, or after a turn ended. */
export const IDLE: SessionStatus = { state: 'stopped', outcome: null, line: null };

/** Reads the outcome from the last non-empty line of Claude's final message (`done: ...`, `blocked: ...`). */
export function parseStatusLine(text: string | null): { outcome: StatusLinePrefix | null; line: string | null } {
  const line =
    text
      ?.split('\n')
      .map((part) => part.trim())
      .findLast((part) => part.length > 0) ?? null;
  if (line === null) return { outcome: null, line: null };
  const prefix = line.slice(0, line.indexOf(':')).toLowerCase();
  const outcome = STATUS_LINE_PREFIXES.find((candidate) => candidate === prefix) ?? null;
  return { outcome, line };
}

export function nextStatus(status: SessionStatus, input: StatusInput): SessionStatus {
  if (status.state === 'exited') return status;
  switch (input.event) {
    case 'exit':
      return { state: 'exited', exitCode: input.exitCode };
    case 'UserPromptSubmit':
    case 'PreToolUse':
      return { state: 'working' };
    case 'Notification':
      // Claude's idle reminder ("waiting for your input") arrives after a turn ended; the stop line says more.
      return status.state === 'stopped' ? status : { state: 'needs-you', why: input.message };
    case 'Stop':
      return { state: 'stopped', ...parseStatusLine(input.lastAssistantText) };
  }
}
