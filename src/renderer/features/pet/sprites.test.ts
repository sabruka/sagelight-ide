import { describe, expect, it } from 'vitest';
import { PET_IDS } from '@shared/pets';
import { BOX, PET_ANIMATIONS, SPRITES, type Sprite } from './sprites';

const PIXELS = /^[.kwg]{24}$/;

const frames = PET_IDS.flatMap((pet) =>
  PET_ANIMATIONS.map((animation) => ({ name: `${pet} ${animation}`, frames: SPRITES[pet][animation] })),
);

describe('sprites', () => {
  it.each([
    ...frames.flatMap(({ name, frames: [a, b] }) => [
      [`${name} 1`, a],
      [`${name} 2`, b],
    ]),
    ['box', BOX],
  ] as [string, Sprite][])('draws %s on 24 rows of 24 pixels, each clear, black, white or grey', (_name, sprite) => {
    expect(sprite).toHaveLength(24);
    for (const row of sprite) expect(row).toMatch(PIXELS);
  });

  it.each(frames.map(({ name, frames }) => [name, frames] as const))(
    'animates %s: its two frames differ',
    (_, [a, b]) => {
      expect(a).not.toEqual(b);
    },
  );
});
