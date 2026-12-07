import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TerminalId } from '@shared/domain';
import { HookEventWatcher, hookSettings, parseHookLine } from './hooks';
import type { HookEvent } from './status';

const SCRIPT = join(import.meta.dirname, '../../../../resources/hooks/record-event.mjs');
const SESSION = '28d305bc-a441-4565-a5d2-bc23504a83cc';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sagelight-hooks-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Pipes a hook payload into the script, as Claude Code does, and returns the lines it appended. */
function runHook(
  payload: object,
  env: Record<string, string> = { SAGELIGHT_TERMINAL_ID: 't1', SAGELIGHT_EVENTS_DIR: dir },
) {
  execFileSync(process.execPath, [SCRIPT], { input: JSON.stringify(payload), env: { ...process.env, ...env } });
  const file = join(dir, 't1.jsonl');
  return existsSync(file) ? readFileSync(file, 'utf8').trimEnd().split('\n') : [];
}

describe('record-event hook script', () => {
  it('appends the Stop event with the last assistant message', () => {
    const lines = runHook({
      session_id: SESSION,
      transcript_path: '/nowhere.jsonl',
      hook_event_name: 'Stop',
      stop_hook_active: false,
      last_assistant_message: 'done: hello',
    });

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toEqual({
      terminalId: 't1',
      event: 'Stop',
      claudeSessionId: SESSION,
      ts: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
      lastAssistantText: 'done: hello',
    });
  });

  it('reads the last assistant text from the transcript when the payload lacks it', () => {
    const transcript = join(dir, 'transcript.jsonl');
    const entry = (text: string, extra: object = {}) =>
      JSON.stringify({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text }] },
        ...extra,
      });
    writeFileSync(
      transcript,
      [
        entry('first answer'),
        JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read' }] } }),
        entry('blocked: no access'),
        entry('a subagent reply', { isSidechain: true }),
        JSON.stringify({ type: 'system', subtype: 'stop_hook_summary' }),
        '',
      ].join('\n'),
    );

    const lines = runHook({ session_id: SESSION, transcript_path: transcript, hook_event_name: 'Stop' });

    expect(parseHookLine(lines[0]!)).toEqual({
      event: 'Stop',
      claudeSessionId: SESSION,
      lastAssistantText: 'blocked: no access',
    });
  });

  it('records the Notification message and plain events', () => {
    runHook({ session_id: SESSION, hook_event_name: 'UserPromptSubmit', prompt: 'hi' });
    const lines = runHook({ session_id: SESSION, hook_event_name: 'Notification', message: 'Claude needs permission' });

    expect(lines.map(parseHookLine)).toEqual([
      { event: 'UserPromptSubmit', claudeSessionId: SESSION },
      { event: 'Notification', claudeSessionId: SESSION, message: 'Claude needs permission' },
    ]);
  });

  it('does nothing outside a Sagelight session', () => {
    expect(runHook({ hook_event_name: 'Stop' }, { SAGELIGHT_TERMINAL_ID: '', SAGELIGHT_EVENTS_DIR: '' })).toEqual([]);
  });
});

describe('hookSettings', () => {
  it('registers the four hooks with a command that runs the script through the shell', () => {
    // A folder name with a space and a quote proves the command quoting.
    const scriptDir = join(dir, "it's here");
    mkdirSync(scriptDir);
    copyFileSync(SCRIPT, join(scriptDir, 'record-event.mjs'));
    const settings = hookSettings(process.execPath, join(scriptDir, 'record-event.mjs')) as {
      hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>>;
    };

    expect(Object.keys(settings.hooks)).toEqual(['UserPromptSubmit', 'PreToolUse', 'Notification', 'Stop']);
    const command = settings.hooks.Stop![0]!.hooks[0]!.command;
    execFileSync('/bin/sh', ['-c', command], {
      input: JSON.stringify({ session_id: SESSION, hook_event_name: 'PreToolUse', tool_name: 'Read' }),
      env: { ...process.env, SAGELIGHT_TERMINAL_ID: 't1', SAGELIGHT_EVENTS_DIR: dir },
    });
    expect(parseHookLine(readFileSync(join(dir, 't1.jsonl'), 'utf8'))).toEqual({
      event: 'PreToolUse',
      claudeSessionId: SESSION,
    });
  });
});

describe('HookEventWatcher', () => {
  it('reports each appended line once, in order, and clears files from an earlier run', async () => {
    writeFileSync(join(dir, 'stale.jsonl'), 'old\n');
    const seen: Array<[TerminalId, HookEvent]> = [];
    const watcher = new HookEventWatcher(dir, (id, event) => seen.push([id, event]));
    watcher.start();
    expect(existsSync(join(dir, 'stale.jsonl'))).toBe(false);

    const file = watcher.fileFor('t1' as TerminalId);
    appendFileSync(file, `${JSON.stringify({ event: 'UserPromptSubmit', claudeSessionId: 's' })}\n{"event":"St`);
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    appendFileSync(file, `op","claudeSessionId":"s","lastAssistantText":"done: ok"}\nnot json\n`);
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    watcher.close();

    expect(seen).toEqual([
      ['t1', { event: 'UserPromptSubmit', claudeSessionId: 's' }],
      ['t1', { event: 'Stop', claudeSessionId: 's', lastAssistantText: 'done: ok' }],
    ]);
  });
});
