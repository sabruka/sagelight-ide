// Where each launch went: the worker app, and the handle it returned (iTerm's session ids), kept in
// `<userData>/launches.json` so Resume still finds a session after Sagelight restarts. Herdr returns no handle (its
// Spaces are found by name), but its record says to look there when Settings names another app.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { LAUNCH_PURPOSES, TERMINAL_APPS, type ItemId, type LaunchPurpose, type TerminalApp } from '@shared/domain';

export interface LaunchRecord {
  itemId: ItemId;
  purpose: LaunchPurpose;
  app: TerminalApp;
  /** Null for an app that finds its sessions by name. */
  handle: string | null;
}

export interface LaunchRecords {
  all(): readonly LaunchRecord[];
  add(record: LaunchRecord): void;
}

/** Older records go first past this many. */
const MAX_RECORDS = 200;

const recordSchema = z.object({
  itemId: z.string().min(1),
  purpose: z.enum(LAUNCH_PURPOSES),
  app: z.enum(TERMINAL_APPS),
  handle: z.string().min(1).nullable(),
});

export class JsonLaunchRecords implements LaunchRecords {
  private records: LaunchRecord[];

  constructor(private readonly file: string) {
    this.records = this.load();
  }

  all(): readonly LaunchRecord[] {
    return this.records;
  }

  add(record: LaunchRecord): void {
    this.records = [...this.records, record].slice(-MAX_RECORDS);
    mkdirSync(dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    writeFileSync(temporary, JSON.stringify(this.records));
    renameSync(temporary, this.file);
  }

  /** A missing or unreadable file means no records; a bad entry is dropped, not the rest. */
  private load(): LaunchRecord[] {
    if (!existsSync(this.file)) return [];
    try {
      const raw: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      if (!Array.isArray(raw)) return [];
      return raw.flatMap((entry) => {
        const parsed = recordSchema.safeParse(entry);
        return parsed.success ? [{ ...parsed.data, itemId: parsed.data.itemId as ItemId }] : [];
      });
    } catch {
      return [];
    }
  }
}
