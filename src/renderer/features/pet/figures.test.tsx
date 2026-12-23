import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PET_IDS } from '@shared/pets';
import {
  GREYSCALE,
  OBJECT_LOOKS,
  ObjectFigure,
  PACKAGE_PALETTE,
  paletteOfHue,
  PET_POSES,
  PetFigure,
  type Palette,
} from './figures';

const TASK = paletteOfHue(200);

/** Every colour a drawing paints with, fills and outlines alike. */
const paints = (markup: string): Set<string> =>
  new Set([...markup.matchAll(/(?:fill|stroke)="([^"]+)"/g)].map(([, colour]) => colour!).filter((c) => c !== 'none'));

const slots = (palette: Palette): Set<string> => new Set(Object.values(palette));

describe('PetFigure', () => {
  const drawn = PET_IDS.map((pet) => ({
    pet,
    poses: PET_POSES.map((pose) => ({
      name: `${pet} ${pose}`,
      frames: [0, 1].map((frame) =>
        renderToStaticMarkup(<PetFigure pet={pet} pose={pose} frame={frame as 0 | 1} size={54} palette={TASK} />),
      ),
    })),
  }));
  const poses = drawn.flatMap(({ poses }) => poses);

  it.each(poses.map(({ name, frames }) => [name, frames] as const))(
    'paints %s in its palette alone: every fill and outline is one of the five paints',
    (_, frames) => {
      for (const markup of frames) expect([...paints(markup)].filter((paint) => !slots(TASK).has(paint))).toEqual([]);
    },
  );

  it.each(drawn.map(({ pet, poses }) => [pet, poses] as const))(
    'draws the %s with all five paints, for its shadows, texture and highlights',
    (_, poses) => {
      const used = new Set(poses.flatMap(({ frames }) => frames.flatMap((markup) => [...paints(markup)])));
      expect([...used].sort()).toEqual([...slots(TASK)].sort());
    },
  );

  it.each(poses.map(({ name, frames }) => [name, frames] as const))(
    'animates %s: its two frames differ',
    (_, frames) => {
      expect(frames[0]).not.toEqual(frames[1]);
    },
  );

  it('is drawn in GREYSCALE without a palette', () => {
    const markup = renderToStaticMarkup(<PetFigure pet="slime" pose="idle" frame={0} size={54} />);
    expect([...paints(markup)].sort()).toEqual([...slots(GREYSCALE)].sort());
  });

  it('is its own svg, placed and sized as asked, so it fits in HTML or inside another SVG', () => {
    const markup = renderToStaticMarkup(<PetFigure pet="kitten" pose="idle" frame={0} size={54} x={12} y={34} />);
    const svg = markup.match(/^<svg [^>]*>/)![0];
    for (const attribute of ['aria-hidden="true"', 'x="12"', 'y="34"', 'width="54"', 'height="54"']) {
      expect(svg).toContain(attribute);
    }
  });
});

describe('paletteOfHue', () => {
  const hsl = (colour: string) => {
    const [, hue, , lightness] = /^hsl\((\d+) (\d+)% (\d+)%\)$/.exec(colour)!;
    return { hue: Number(hue), lightness: Number(lightness) };
  };

  it('dresses a pet in one hue: a body, a lighter tint, a darker shade and a shine of it, and near-black ink', () => {
    const { main, light, shade, shine, ink } = paletteOfHue(137);

    for (const colour of [main, light, shade, shine]) expect(hsl(colour).hue).toBe(137);
    expect(hsl(shine).lightness).toBeGreaterThan(hsl(light).lightness);
    expect(hsl(light).lightness).toBeGreaterThan(hsl(main).lightness);
    expect(hsl(main).lightness).toBeGreaterThan(hsl(shade).lightness);
    expect(ink).toBe(GREYSCALE.ink);
  });

  it('gives different hues different paints', () => {
    expect(paletteOfHue(20).main).not.toBe(paletteOfHue(200).main);
  });
});

describe('ObjectFigure', () => {
  const drawn = OBJECT_LOOKS.map((look) => ({
    look,
    frames: [0, 1].map((frame) =>
      renderToStaticMarkup(<ObjectFigure look={look} frame={frame as 0 | 1} size={30} palette={TASK} />),
    ),
  }));
  const dressed = drawn.filter(({ look }) => look !== 'package');

  it.each(dressed.map(({ look, frames }) => [look, frames] as const))(
    "draws the %s in all five of its task's paints and nothing else",
    (_, frames) => {
      const used = new Set(frames.flatMap((markup) => [...paints(markup)]));
      expect([...used].sort()).toEqual([...slots(TASK)].sort());
    },
  );

  it('keeps a package cardboard, in five browns and ink, whatever task it holds', () => {
    const [frames] = drawn.filter(({ look }) => look === 'package').map(({ frames }) => frames);
    for (const markup of frames!) expect([...paints(markup)].sort()).toEqual([...slots(PACKAGE_PALETTE)].sort());
  });

  it.each(['shiny-box', 'sick', 'resting', 'happy'] as const)('animates the %s: its two frames differ', (look) => {
    const [first, second] = drawn.find((object) => object.look === look)!.frames;
    expect(first).not.toEqual(second);
  });
});
