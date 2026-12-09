import { describe, expect, it } from 'vitest';
import type { IntakeEntry, IsoDate, ItemId, TerminalApp } from '@shared/domain';
import { makeItem } from '../../domain/testing/items';
import type { OpenWindow } from '../launch/launch-service';
import { FinishedWindows, finishedReason } from './finished-windows';

const entry = (item: ReturnType<typeof makeItem>, parked = false): IntakeEntry => ({
  item,
  ranking: { rank: 1, score: 50, horizon: 'short', rationale: 'invented' },
  visibility: parked
    ? { state: 'parked', at: '2026-12-08T09:00:00.000Z' as IsoDate, reason: null, fingerprint: 'f' }
    : { state: 'active' },
  feedback: [],
  changedSincePark: false,
  addedAt: null,
});

const done = makeItem('jira', 'PLAT-1', { title: 'Fix the login', metadata: { status: 'Done' } });
const working = makeItem('jira', 'PLAT-2', { metadata: { status: 'In Progress' } });
const parked = makeItem('slack', 'C1/1765000000.000100', { metadata: {} });

const window = (app: TerminalApp, handle: string, title: string, itemId: string): OpenWindow => ({
  app,
  handle,
  title,
  itemId: itemId as ItemId,
  purpose: 'pick-up',
});

function setup(fail: string[] = []) {
  const closed: string[] = [];
  const windows = new FinishedWindows({
    windows: async () => [
      window('herdr', 'h1', 'PLAT-1', done.id),
      window('herdr', 'h2', 'PLAT-2', working.id),
      window('native', 's1', 'Ravi asks', parked.id),
      window('iterm', 'i1', 'QA PLAT-9', 'jira:PLAT-9'),
    ],
    entries: () => [entry(done), entry(working), entry(parked, true)],
    close: async (app, handle) => {
      if (fail.includes(handle)) throw new Error('it would not close');
      closed.push(`${app} ${handle}`);
    },
  });
  return { windows, closed };
}

describe('finishedReason', () => {
  it('names a finished ticket’s status, a parked item, or one Intake no longer has; null for work under way', () => {
    expect(finishedReason(entry(done))).toBe('Done');
    expect(finishedReason(entry(parked, true))).toBe('Parked');
    expect(finishedReason(undefined)).toBe('No longer in Intake');
    expect(finishedReason(entry(working))).toBeNull();
  });
});

describe('FinishedWindows', () => {
  it('lists only the windows open on finished work', async () => {
    expect(await setup().windows.list()).toEqual([
      { id: 'herdr h1', app: 'herdr', title: 'PLAT-1', itemTitle: 'Fix the login', reason: 'Done' },
      { id: 'native s1', app: 'native', title: 'Ravi asks', itemTitle: parked.title, reason: 'Parked' },
      { id: 'iterm i1', app: 'iterm', title: 'QA PLAT-9', itemTitle: null, reason: 'No longer in Intake' },
    ]);
  });

  it('closes the named ones still finished, never one under way, and reports any that would not close', async () => {
    const { windows, closed } = setup(['i1']);

    const result = await windows.close(['herdr h1', 'herdr h2', 'iterm i1', 'native gone']);

    expect(closed).toEqual(['herdr h1']);
    expect(result).toEqual({ closed: ['PLAT-1'], failed: [{ title: 'QA PLAT-9', reason: 'it would not close' }] });
  });
});
