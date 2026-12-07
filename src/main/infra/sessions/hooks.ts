// Claude Code hooks: the settings that register them, and the watcher that reads what they record.
// Each Claude session appends to its own `<eventsDir>/<terminalId>.jsonl`, so no two writers share a file.

import {
  closeSync,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  rmSync,
  watch,
  type FSWatcher,
} from 'node:fs';
import { basename, join } from 'node:path';
import { z } from 'zod';
import type { TerminalId } from '@shared/domain';
import type { HookEvent } from './status';

/** Env vars the hook script reads; set on every Claude pty. */
export const HOOK_ENV = { terminalId: 'SAGELIGHT_TERMINAL_ID', eventsDir: 'SAGELIGHT_EVENTS_DIR' } as const;

const posixQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

/**
 * The `--settings` JSON for Claude sessions. Claude runs hook commands through a shell, so the command holds
 * only Sagelight's own quoted paths. ELECTRON_RUN_AS_NODE is set on the hook alone, never on the pty, so
 * Electron apps that Claude starts still run as apps.
 */
export function hookSettings(nodeBinary: string, script: string): object {
  const hooks = [
    { type: 'command', command: `ELECTRON_RUN_AS_NODE=1 ${posixQuote(nodeBinary)} ${posixQuote(script)}` },
  ];
  return {
    hooks: {
      UserPromptSubmit: [{ hooks }],
      PreToolUse: [{ matcher: '*', hooks }],
      Notification: [{ hooks }],
      Stop: [{ hooks }],
    },
  };
}

const sessionId = z.string().nullable();
const HookRecord = z.discriminatedUnion('event', [
  z.object({ event: z.enum(['UserPromptSubmit', 'PreToolUse']), claudeSessionId: sessionId }),
  z.object({ event: z.literal('Notification'), claudeSessionId: sessionId, message: z.string() }),
  z.object({ event: z.literal('Stop'), claudeSessionId: sessionId, lastAssistantText: z.string().nullable() }),
]);

/** Parses one line the hook script wrote. Null for anything malformed. */
export function parseHookLine(line: string): HookEvent | null {
  try {
    const parsed = HookRecord.safeParse(JSON.parse(line));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const SUFFIX = '.jsonl';

/** Watches the events folder and reports each new hook line, keyed by the terminal that produced it. */
export class HookEventWatcher {
  private readonly offsets = new Map<string, number>();
  private watcher: FSWatcher | null = null;

  constructor(
    readonly dir: string,
    private readonly onEvent: (id: TerminalId, event: HookEvent) => void,
  ) {}

  /** Starts watching. Event files left by an earlier run are deleted: their terminals died with that run. */
  start(): void {
    mkdirSync(this.dir, { recursive: true });
    for (const name of readdirSync(this.dir)) {
      if (name.endsWith(SUFFIX)) rmSync(join(this.dir, name), { force: true });
    }
    this.watcher = watch(this.dir, (_type, name) => {
      if (name?.endsWith(SUFFIX)) this.drain(name);
    });
  }

  /** The path the hook script appends to for this terminal. */
  fileFor(id: TerminalId): string {
    return join(this.dir, `${id}${SUFFIX}`);
  }

  /** Drops a finished terminal's events file. */
  forget(id: TerminalId): void {
    this.offsets.delete(`${id}${SUFFIX}`);
    rmSync(this.fileFor(id), { force: true });
  }

  close(): void {
    this.watcher?.close();
    this.watcher = null;
  }

  /** Reads every complete line appended since the last drain. */
  private drain(name: string): void {
    const offset = this.offsets.get(name) ?? 0;
    let chunk: string;
    try {
      const fd = openSync(join(this.dir, name), 'r');
      try {
        const buffer = Buffer.alloc(Math.max(0, fstatSync(fd).size - offset));
        readSync(fd, buffer, 0, buffer.length, offset);
        chunk = buffer.toString('utf8');
      } finally {
        closeSync(fd);
      }
    } catch {
      return; // deleted between the event and the read
    }
    const end = chunk.lastIndexOf('\n') + 1;
    if (end === 0) return;
    this.offsets.set(name, offset + Buffer.byteLength(chunk.slice(0, end)));
    const id = basename(name, SUFFIX) as TerminalId;
    for (const line of chunk.slice(0, end).split('\n')) {
      const event = line.trim() ? parseHookLine(line) : null;
      if (event) this.onEvent(id, event);
    }
  }
}
