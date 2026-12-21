import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PET_IDS } from '@shared/pets';
import { PackageFigure, PetFigure, type PetPose } from './figures';

const POSES: readonly PetPose[] = ['idle', 'move', 'play'];
const TASK = { body: 'hsl(200 70% 62%)', shade: 'hsl(200 55% 38%)' };

/** Every colour a drawing paints with, fills and outlines alike. */
const paints = (markup: string): Set<string> =>
  new Set([...markup.matchAll(/(?:fill|stroke)="([^"]+)"/g)].map(([, colour]) => colour!).filter((c) => c !== 'none'));

describe('PetFigure', () => {
  const drawn = PET_IDS.flatMap((pet) =>
    POSES.map((pose) => ({
      name: `${pet} ${pose}`,
      frames: [0, 1].map((frame) =>
        renderToStaticMarkup(<PetFigure pet={pet} pose={pose} frame={frame as 0 | 1} size={54} palette={TASK} />),
      ),
    })),
  );

  it("paints every pet in the palette's body and shade and one ink, nothing else", () => {
    const used = new Set(drawn.flatMap(({ frames }) => frames.flatMap((markup) => [...paints(markup)])));
    expect(used).toContain(TASK.body);
    expect(used).toContain(TASK.shade);
    expect([...used].filter((colour) => colour !== TASK.body && colour !== TASK.shade)).toHaveLength(1);
  });

  it.each(drawn.map(({ name, frames }) => [name, frames] as const))(
    'animates %s: its two frames differ',
    (_, frames) => {
      expect(frames[0]).not.toEqual(frames[1]);
    },
  );

  it('is its own svg, placed and sized as asked, so it fits in HTML or inside another SVG', () => {
    const markup = renderToStaticMarkup(<PetFigure pet="kitten" pose="idle" frame={0} size={54} x={12} y={34} />);
    const svg = markup.match(/^<svg [^>]*>/)![0];
    for (const attribute of ['aria-hidden="true"', 'x="12"', 'y="34"', 'width="54"', 'height="54"']) {
      expect(svg).toContain(attribute);
    }
  });
});

describe('PackageFigure', () => {
  it('is brown cardboard with an ink outline', () => {
    const used = paints(renderToStaticMarkup(<PackageFigure size={50} />));
    expect([...used].sort()).toEqual(['#111111', '#8a5a2b', '#c08a52']);
  });
});
