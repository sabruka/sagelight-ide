// Claude Code hook for the sessions Sagelight starts. Claude runs it on UserPromptSubmit, PreToolUse,
// Notification and Stop, through Sagelight's own binary with ELECTRON_RUN_AS_NODE=1, so no Node install is needed.
// It reads the hook JSON from stdin and appends one line to `$SAGELIGHT_EVENTS_DIR/$SAGELIGHT_TERMINAL_ID.jsonl`.
// It prints nothing to stdout and always exits 0, so it never blocks or steers Claude.

import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

/** Text of the last main-thread assistant message in a Claude Code transcript (JSONL). */
function lastAssistantText(transcriptPath) {
  if (typeof transcriptPath !== 'string') return null;
  const lines = readFileSync(transcriptPath, 'utf8').split('\n');
  for (const line of lines.reverse()) {
    if (!line.includes('"assistant"')) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.type !== 'assistant' || entry.isSidechain) continue;
    const blocks = Array.isArray(entry.message?.content) ? entry.message.content : [];
    const text = blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n');
    if (text.trim()) return text;
  }
  return null;
}

function toRecord(terminalId, input) {
  const event = input.hook_event_name;
  const base = { terminalId, event, claudeSessionId: input.session_id ?? null, ts: new Date().toISOString() };
  if (event === 'Notification') return { ...base, message: String(input.message ?? '') };
  if (event === 'Stop') {
    const lastText = input.last_assistant_message ?? lastAssistantText(input.transcript_path);
    return { ...base, lastAssistantText: lastText };
  }
  return base;
}

const { SAGELIGHT_TERMINAL_ID: terminalId, SAGELIGHT_EVENTS_DIR: eventsDir } = process.env;
try {
  if (terminalId && eventsDir) {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    appendFileSync(join(eventsDir, `${terminalId}.jsonl`), `${JSON.stringify(toRecord(terminalId, input))}\n`);
  }
} catch (error) {
  process.stderr.write(`sagelight hook: ${String(error)}\n`);
}
