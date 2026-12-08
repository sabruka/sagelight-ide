import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HookEventTail } from './hook-events';

describe('HookEventTail', () => {
  it('reads each new event line once, by terminal, skipping blank and broken lines and other files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sagelight-hooks-'));
    const events: [string, unknown][] = [];
    const tail = new HookEventTail(dir, (terminalId, payload) => events.push([terminalId, payload]));
    const file = join(dir, 't1.jsonl');

    writeFileSync(file, '{"hook_event_name":"UserPromptSubmit"}\n\n');
    tail.drain('t1.jsonl');
    appendFileSync(file, 'not json\n{"hook_event_name":"Stop"}\n{"hook_event_name":"Noti');
    tail.drain('t1.jsonl');
    appendFileSync(file, 'fication"}\n');
    tail.drain('t1.jsonl');
    writeFileSync(join(dir, 'notes.txt'), 'x\n');
    tail.drain('notes.txt');

    expect(events).toEqual([
      ['t1', { hook_event_name: 'UserPromptSubmit' }],
      ['t1', { hook_event_name: 'Stop' }],
      ['t1', { hook_event_name: 'Notification' }],
    ]);
  });
});
