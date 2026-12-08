import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PetLibrary } from './pet-library';

let root: string;
let bundled: string;
let own: string;
const put = (dir: string, name: string, bytes = name) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), bytes);
};
const dataUrl = (text: string) => `data:image/png;base64,${Buffer.from(text).toString('base64')}`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sagelight-pets-'));
  bundled = join(root, 'bundled');
  own = join(root, 'own');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('PetLibrary', () => {
  it('finds every <VPET>_<ACTION>_<FRAME>.png, in any folder depth, and lists each pet with its actions', () => {
    put(join(bundled, 'flicker'), 'flicker_default_0.png');
    put(join(bundled, 'flicker'), 'flicker_default_1.png');
    put(join(bundled, 'flicker'), 'flicker_sleeping_0.png');
    put(bundled, 'slirdy_tech_basic_0.png');
    put(bundled, 'notes.txt');
    put(bundled, 'flicker_default.png');

    expect(new PetLibrary([bundled, own]).list()).toEqual([
      { id: 'flicker', name: 'FLICKER', actions: ['default', 'sleeping'] },
      { id: 'slirdy', name: 'SLIRDY', actions: ['tech_basic'] },
    ]);
  });

  it('gives each action its frames in number order, as data URLs', () => {
    for (const frame of [10, 2, 0, 1]) put(bundled, `flicker_dance_${frame}.png`, `frame ${frame}`);

    expect(new PetLibrary([bundled]).frames('flicker')).toEqual({
      dance: ['frame 0', 'frame 1', 'frame 2', 'frame 10'].map(dataUrl),
    });
  });

  it('lets the owner add pets and actions, and replace a bundled action, from their own folder', () => {
    put(bundled, 'flicker_default_0.png', 'bundled idle');
    put(bundled, 'flicker_cheer_0.png', 'bundled cheer');
    put(own, 'flicker_cheer_0.png', 'my cheer');
    put(own, 'flicker_coding_0.png', 'my coding');
    put(own, 'gizmo_default_0.png', 'gizmo');

    const library = new PetLibrary([bundled, own]);

    expect(library.list().map((pet) => [pet.id, pet.actions])).toEqual([
      ['flicker', ['cheer', 'coding', 'default']],
      ['gizmo', ['default']],
    ]);
    expect(library.frames('flicker')).toEqual({
      cheer: [dataUrl('my cheer')],
      coding: [dataUrl('my coding')],
      default: [dataUrl('bundled idle')],
    });
  });

  it('has nothing for an unknown pet or a missing folder', () => {
    const library = new PetLibrary([join(root, 'nowhere')]);
    expect(library.list()).toEqual([]);
    expect(library.frames('flicker')).toEqual({});
  });
});
