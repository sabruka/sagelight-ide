import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { HANDOFF_KINDS, STATUS_LINE_PREFIXES, type PastSession } from '@shared/domain';

const Status = z.discriminatedUnion('state', [
  z.object({ state: z.literal('working') }),
  z.object({ state: z.literal('needs-you'), why: z.string() }),
  z.object({
    state: z.literal('stopped'),
    outcome: z.enum(STATUS_LINE_PREFIXES).nullable(),
    line: z.string().nullable(),
  }),
  z.object({ state: z.literal('exited'), exitCode: z.number() }),
]);

const PastSessions = z.array(
  z.object({
    claudeSessionId: z.string(),
    title: z.string(),
    cwd: z.string(),
    itemId: z.string().nullable(),
    // Sessions from hand-offs Sagelight no longer offers (review, fix-checks) stay listed, as plain sessions.
    handoff: z.enum(HANDOFF_KINDS).nullable().catch(null),
    endedAt: z.string(),
    lastStatus: Status,
  }),
);

function load(file: string): PastSession[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return []; // missing or not JSON
  }
  const parsed = PastSessions.safeParse(raw);
  if (!parsed.success) {
    console.error(`[sessions] ignoring unreadable ${file}: ${parsed.error.message}`);
    return [];
  }
  return parsed.data as PastSession[];
}

/** Finished Claude sessions that can be resumed, kept in one JSON file that only this store writes. */
export class PastSessionsStore {
  private sessions: PastSession[];

  constructor(
    private readonly file: string,
    private readonly limit = 200,
  ) {
    this.sessions = load(file);
  }

  /** Newest first. */
  list(): readonly PastSession[] {
    return this.sessions;
  }

  get(claudeSessionId: string): PastSession | null {
    return this.sessions.find((session) => session.claudeSessionId === claudeSessionId) ?? null;
  }

  /** Adds the session, replacing any earlier entry for the same Claude session (a resume), and saves. */
  record(session: PastSession): void {
    this.sessions = [session, ...this.sessions.filter((past) => past.claudeSessionId !== session.claudeSessionId)]
      .sort((a, b) => b.endedAt.localeCompare(a.endedAt))
      .slice(0, this.limit);
    mkdirSync(dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(this.sessions, null, 2)}\n`);
    renameSync(temp, this.file);
  }
}
