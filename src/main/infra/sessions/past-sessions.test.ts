import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IsoDate, PastSession } from '@shared/domain';
import { PastSessionsStore } from './past-sessions';

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sagelight-past-'));
  file = join(dir, 'sessions', 'past.json');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const past = (claudeSessionId: string, endedAt: string, title = claudeSessionId): PastSession => ({
  claudeSessionId,
  title,
  cwd: '/tmp/work',
  itemId: null,
  handoff: null,
  endedAt: endedAt as IsoDate,
  lastStatus: { state: 'stopped', outcome: 'done', line: 'done: hello' },
});

describe('PastSessionsStore', () => {
  it('lists newest first and survives a restart', () => {
    const store = new PastSessionsStore(file);
    store.record(past('a', '2026-12-07T10:00:00.000Z'));
    store.record(past('b', '2026-12-07T11:00:00.000Z'));

    const reopened = new PastSessionsStore(file);
    expect(reopened.list().map((session) => session.claudeSessionId)).toEqual(['b', 'a']);
    expect(reopened.get('a')).toEqual(past('a', '2026-12-07T10:00:00.000Z'));
  });

  it('replaces the entry when a resumed session ends again', () => {
    const store = new PastSessionsStore(file);
    store.record(past('a', '2026-12-07T10:00:00.000Z', 'first'));
    store.record(past('b', '2026-12-07T11:00:00.000Z'));
    store.record(past('a', '2026-12-07T12:00:00.000Z', 'resumed'));

    expect(store.list().map((session) => session.title)).toEqual(['resumed', 'b']);
  });

  it('keeps only the newest entries and leaves no temp file behind', () => {
    const store = new PastSessionsStore(file, 2);
    for (const hour of [10, 11, 12]) store.record(past(`s${hour}`, `2026-12-07T${hour}:00:00.000Z`));

    expect(store.list().map((session) => session.claudeSessionId)).toEqual(['s12', 's11']);
    expect(readdirSync(join(dir, 'sessions'))).toEqual(['past.json']);
  });

  it('starts empty when the file is missing or malformed', () => {
    expect(new PastSessionsStore(file).list()).toEqual([]);
    const wrongShape = join(dir, 'wrong-shape.json');
    writeFileSync(wrongShape, JSON.stringify([{ claudeSessionId: 1 }]));
    expect(new PastSessionsStore(wrongShape).list()).toEqual([]);
    const notJson = join(dir, 'not-json.json');
    writeFileSync(notJson, '[{"claudeSess');
    expect(new PastSessionsStore(notJson).list()).toEqual([]);
  });

  it('keeps a session from a hand-off Sagelight no longer offers, as a plain session', () => {
    const old = join(dir, 'old.json');
    writeFileSync(old, JSON.stringify([{ ...past('r', '2026-12-07T10:00:00.000Z'), handoff: 'review' }]));

    expect(new PastSessionsStore(old).list()).toEqual([past('r', '2026-12-07T10:00:00.000Z')]);
  });
});
