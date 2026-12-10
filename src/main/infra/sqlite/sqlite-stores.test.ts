import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FeedbackId, ItemId, PriorityFeedback, Ranking } from '@shared/domain';
import type { StoredRefresh } from '../../domain/ports';
import { iso, makeItem } from '../../domain/testing/items';
import { openDatabase, type Db } from './database';
import { SqliteAddedItemStore } from './sqlite-added-item-store';
import { SqliteFeedbackStore } from './sqlite-feedback-store';
import { SqliteIntakeRepository } from './sqlite-intake-repository';
import { SqliteItemStateStore } from './sqlite-item-state-store';
import { SqliteReviewRequestLog } from './sqlite-review-request-log';
import { SqlitePinStore } from './sqlite-pin-store';
import { SqliteWorkedOnStore } from './sqlite-worked-on-store';

let dir: string;
let path: string;
const open: Db[] = [];
const db = () => {
  const handle = openDatabase(path);
  open.push(handle);
  return handle;
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sagelight-sqlite-'));
  path = join(dir, 'sagelight.db');
});

afterEach(() => {
  for (const handle of open.splice(0)) handle.close();
  rmSync(dir, { recursive: true, force: true });
});

const pr = makeItem('github-pr', 'acme/api#1', { metadata: { role: 'review-requested', ci: null, draft: false } });
const ticket = makeItem('jira', 'PLAT-1', { metadata: { priority: 'High' }, workspaceKey: 'PLAT' });

function refresh(items = [pr, ticket], finishedAt = iso('2026-12-07T09:00:00Z')): StoredRefresh {
  return {
    finishedAt,
    rankedBy: 'claude',
    rankingNotice: null,
    items,
    rankings: new Map<ItemId, Ranking>(
      items.map((item, i) => [item.id, { rank: i + 1, score: 80 - i, horizon: 'short', rationale: `reason ${i}` }]),
    ),
    sources: {
      github: { state: 'ok', finishedAt, count: 1 },
      jira: { state: 'error', finishedAt, message: 'timed out' },
      slack: { state: 'needs-setup', hint: 'Connect Slack' },
      alerts: { state: 'needs-setup', hint: 'Set your team' },
    },
  };
}

describe('database', () => {
  it('migrates once and keeps data across reopen', () => {
    new SqliteIntakeRepository(db()).saveRefresh(refresh());

    const reopened = db();

    expect(reopened.pragma('user_version', { simple: true })).toBe(6);
    expect(new SqliteIntakeRepository(reopened).loadLatestRefresh()?.items).toHaveLength(2);
  });
});

describe('SqliteIntakeRepository', () => {
  it('has nothing to load before the first refresh', () => {
    const repo = new SqliteIntakeRepository(db());

    expect(repo.loadLatestRefresh()).toBeNull();
    expect(repo.loadDisplayOrder()).toBeNull();
  });

  it('loads the latest refresh exactly as saved', () => {
    const repo = new SqliteIntakeRepository(db());
    repo.saveRefresh(refresh([pr], iso('2026-12-06T09:00:00Z')));
    const latest = refresh();
    repo.saveRefresh(latest);

    expect(new SqliteIntakeRepository(db()).loadLatestRefresh()).toEqual(latest);
  });

  it('reads a source a stored run does not name as idle, keeping the statuses it does name', () => {
    const handle = db();
    new SqliteIntakeRepository(handle).saveRefresh(refresh());
    const { alerts: _added, ...older } = refresh().sources;
    handle.prepare('UPDATE refresh_runs SET sources = ?').run(JSON.stringify(older));

    expect(new SqliteIntakeRepository(handle).loadLatestRefresh()?.sources).toEqual({
      ...older,
      alerts: { state: 'idle' },
    });
  });

  it('keeps the display order of the latest refresh until the next one', () => {
    const repo = new SqliteIntakeRepository(db());
    repo.saveRefresh(refresh());
    repo.saveDisplayOrder([ticket.id, pr.id]);

    expect(new SqliteIntakeRepository(db()).loadDisplayOrder()).toEqual([ticket.id, pr.id]);

    repo.saveRefresh(refresh());
    expect(repo.loadDisplayOrder()).toBeNull();
  });

  it('prunes old runs and the items only they referenced', () => {
    const handle = db();
    const repo = new SqliteIntakeRepository(handle, 2);
    repo.saveRefresh(refresh([pr, ticket]));
    repo.saveRefresh(refresh([ticket]));
    repo.saveRefresh(refresh([ticket]));

    const count = (table: string) => (handle.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    expect(count('refresh_runs')).toBe(2);
    expect(count('items')).toBe(1);
  });
});

describe('SqliteFeedbackStore', () => {
  const feedback = (n: number, createdAt: string, active = true): PriorityFeedback => ({
    id: `fb-${n}` as FeedbackId,
    itemId: ticket.id,
    itemSnapshot: { kind: ticket.kind, title: ticket.title, metadata: ticket.metadata },
    direction: n % 2 ? 'up' : 'down',
    reason: `invented reason ${n}`,
    createdAt: iso(createdAt),
    active,
  });

  it('lists feedback newest first and survives reopen', () => {
    const store = new SqliteFeedbackStore(db());
    const older = feedback(1, '2026-12-01T09:00:00Z');
    const newer = feedback(2, '2026-12-02T09:00:00Z');
    store.add(older);
    store.add(newer);

    expect(new SqliteFeedbackStore(db()).list()).toEqual([newer, older]);
  });

  it('lists only active feedback, up to the limit', () => {
    const store = new SqliteFeedbackStore(db());
    store.add(feedback(1, '2026-12-01T09:00:00Z'));
    store.add(feedback(2, '2026-12-02T09:00:00Z', false));
    store.add(feedback(3, '2026-12-03T09:00:00Z'));
    store.add(feedback(5, '2026-12-04T09:00:00Z'));

    expect(store.listActive(2).map((f) => f.id)).toEqual(['fb-5', 'fb-3']);
  });

  it('toggles and removes entries', () => {
    const store = new SqliteFeedbackStore(db());
    store.add(feedback(1, '2026-12-01T09:00:00Z'));
    store.add(feedback(2, '2026-12-02T09:00:00Z'));

    store.setActive('fb-1' as FeedbackId, false);
    store.remove('fb-2' as FeedbackId);

    expect(store.list()).toEqual([{ ...feedback(1, '2026-12-01T09:00:00Z'), active: false }]);
  });
});

describe('SqliteItemStateStore', () => {
  const parked = {
    state: 'parked',
    at: iso('2026-12-07T09:00:00Z'),
    reason: 'Waiting on design',
    fingerprint: 'abc123',
  } as const;
  const snoozed = { state: 'snoozed', at: iso('2026-12-07T09:00:00Z'), until: iso('2026-12-08T09:00:00Z') } as const;

  it('reports items without a row as active', () => {
    expect(new SqliteItemStateStore(db()).get(pr.id)).toEqual({ state: 'active' });
  });

  it('stores parked and snoozed items and survives reopen', () => {
    const store = new SqliteItemStateStore(db());
    store.set(pr.id, parked);
    store.set(ticket.id, snoozed);

    const reopened = new SqliteItemStateStore(db());
    expect(reopened.get(pr.id)).toEqual(parked);
    expect(reopened.all()).toEqual(
      new Map<ItemId, unknown>([
        [pr.id, parked],
        [ticket.id, snoozed],
      ]),
    );
  });

  it('replaces a park with a snooze, and clears back to active', () => {
    const store = new SqliteItemStateStore(db());
    store.set(pr.id, parked);
    store.set(pr.id, snoozed);
    expect(store.get(pr.id)).toEqual(snoozed);

    store.clear(pr.id);
    expect(store.get(pr.id)).toEqual({ state: 'active' });
  });
});

describe('SqliteAddedItemStore', () => {
  const at = iso('2026-12-07T09:00:00Z');
  const later = iso('2026-12-07T10:00:00Z');

  it('adds, lists oldest first, and survives reopen', () => {
    new SqliteAddedItemStore(db()).add([ticket, pr], at);

    expect(new SqliteAddedItemStore(db()).all()).toEqual([
      { item: ticket, addedAt: at },
      { item: pr, addedAt: at },
    ]);
  });

  it('takes the new copy of an item added again, keeping when it was first added', () => {
    const store = new SqliteAddedItemStore(db());
    store.add([ticket], at);
    const renamed = { ...ticket, title: 'Invented: renamed' };
    store.add([renamed], later);

    expect(store.all()).toEqual([{ item: renamed, addedAt: at }]);
  });

  it('removes an item, and ignores one it never had', () => {
    const store = new SqliteAddedItemStore(db());
    store.add([ticket, pr], at);
    store.remove(ticket.id);
    store.remove('jira:NOPE-1' as ItemId);

    expect(store.all()).toEqual([{ item: pr, addedAt: at }]);
  });
});

describe('SqliteReviewRequestLog', () => {
  const web = 'https://github.com/acme/web/pull/7';
  const api = 'https://github.com/acme/api/pull/9';

  const link = (n: number) => `https://invented.slack.com/archives/C0INVENTED/p176500000000000${n}`;

  it("keeps the latest request per PR, with that request's message link, across reopening", () => {
    new SqliteReviewRequestLog(db()).record([
      { url: web, at: iso('2026-12-07T09:00:00Z'), messageUrl: link(1) },
      { url: api, at: iso('2026-12-06T09:00:00Z'), messageUrl: link(2) },
    ]);
    new SqliteReviewRequestLog(db()).record([
      { url: web, at: iso('2026-12-05T09:00:00Z'), messageUrl: link(3) },
      { url: api, at: iso('2026-12-07T12:00:00Z'), messageUrl: null },
    ]);

    expect(new SqliteReviewRequestLog(db()).latest()).toEqual(
      new Map([
        [web, { at: '2026-12-07T09:00:00.000Z', messageUrl: link(1) }],
        [api, { at: '2026-12-07T12:00:00.000Z', messageUrl: null }],
      ]),
    );
  });
});

describe('SqlitePinStore', () => {
  const web = 'github-pr:acme/web#7' as ItemId;
  const ticket = 'jira:PLAT-1' as ItemId;

  it("keeps the owner's latest pin or unpin per item, across reopening", () => {
    new SqlitePinStore(db()).set(web, true, iso('2026-12-07T09:00:00Z'));
    new SqlitePinStore(db()).set(ticket, true, iso('2026-12-07T10:00:00Z'));
    new SqlitePinStore(db()).set(ticket, false, iso('2026-12-07T11:00:00Z'));

    expect(new SqlitePinStore(db()).all()).toEqual(
      new Map([
        [web, { pinned: true, at: '2026-12-07T09:00:00.000Z' }],
        [ticket, { pinned: false, at: '2026-12-07T11:00:00.000Z' }],
      ]),
    );
  });
});

describe('SqliteWorkedOnStore', () => {
  it('remembers every item worked on, across reopening, and ignores repeats', () => {
    const ticket = 'jira:PLAT-1' as ItemId;
    const other = 'jira:PLAT-2' as ItemId;
    new SqliteWorkedOnStore(db()).add([ticket], iso('2026-12-07T09:00:00Z'));
    new SqliteWorkedOnStore(db()).add([ticket, other], iso('2026-12-07T10:00:00Z'));
    new SqliteWorkedOnStore(db()).add([], iso('2026-12-07T11:00:00Z'));

    expect(new SqliteWorkedOnStore(db()).all()).toEqual(new Set([ticket, other]));
  });
});
