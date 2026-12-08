import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ItemId } from '@shared/domain';
import { JsonLaunchRecords, type LaunchRecord } from './launch-records';

let dir: string;
let file: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'sagelight-records-')));
  file = join(dir, 'profile', 'launches.json');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const record = (handle: string): LaunchRecord => ({
  itemId: 'jira:PLAT-482' as ItemId,
  purpose: 'pick-up',
  app: 'iterm',
  handle,
});

describe('JsonLaunchRecords', () => {
  it('starts empty and keeps what it adds for the next launch', () => {
    const records = new JsonLaunchRecords(file);
    expect(records.all()).toEqual([]);

    records.add(record('a'));
    records.add(record('b'));

    expect(new JsonLaunchRecords(file).all()).toEqual([record('a'), record('b')]);
  });

  it('keeps the newest 200', () => {
    const records = new JsonLaunchRecords(file);
    for (let index = 0; index < 205; index += 1) records.add(record(`h${index}`));

    const kept = new JsonLaunchRecords(file).all();
    expect(kept).toHaveLength(200);
    expect(kept[0]?.handle).toBe('h5');
  });

  it('drops bad entries and reads an unreadable file as empty', () => {
    const records = new JsonLaunchRecords(file);
    records.add(record('a'));
    const stored = JSON.parse(readFileSync(file, 'utf8')) as unknown[];
    writeFileSync(
      file,
      JSON.stringify([...stored, { itemId: 'x', purpose: 'investigate', app: 'iterm', handle: 'h' }]),
    );
    expect(new JsonLaunchRecords(file).all()).toEqual([record('a')]);

    writeFileSync(file, '{not json');
    expect(new JsonLaunchRecords(file).all()).toEqual([]);
  });
});
