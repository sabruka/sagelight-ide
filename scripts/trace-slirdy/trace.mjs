// Traces the owner's pixel-art Slirdy frames into smooth SVG paths and writes slirdy.tsx from them.
//
//   node scripts/trace-slirdy/trace.mjs [out.tsx]   (default: src/renderer/features/pet/slirdy.tsx, then prettier)
//
// The frames in ./frames are the Slirdy's from rpi_vpet, as Sagelight's old VPet port shipped them.
//
// 1. Each pixel's colour becomes one of three paints: black ink, the dark hoodie green shade, the light green body.
// 2. The edges between pixels of different paints form a planar map. Its chains, the runs of edge between two corners
//    where three or more paints meet, are smoothed once each with those corners pinned, so a boundary shared by two
//    layers is the same curve in both and no seam opens between them.
// 3. Each paint's layer is everything painted it or a paint above it (ink under shade under body), so the layers stack
//    without gaps. Its outline is the chains that cross it, joined into loops and written as quadratic B-splines.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPng } from './png.mjs';

const REPO = join(import.meta.dirname, '..', '..');
const ORIGINALS = join(import.meta.dirname, 'frames');
const out = process.argv[2] ?? `${REPO}/src/renderer/features/pet/slirdy.tsx`;

/** Which original frames each pose's two frames trace. */
export const SOURCES = {
  idle: ['slirdy_default_0', 'slirdy_default_2'],
  move: ['slirdy_chase_0', 'slirdy_chase_1'],
  play: ['slirdy_playing_0', 'slirdy_playing_1'],
};

const INK = 1;
const SHADE = 2;
const BODY = 3;
const LAYERS = [
  [INK, 'ink'],
  [SHADE, 'shade'],
  [BODY, 'body'],
];
const HAIR = { ink: INK, shade: SHADE, body: BODY }[process.env.HAIR ?? 'shade'];
/** The original's five colours, as paints. */
const PAINT_OF = { '000000': INK, '4b9255': SHADE, abe064: BODY, ffffff: BODY, f85e97: HAIR };

/** Box units per original pixel. */
const SCALE = Number(process.env.SCALE ?? 0.66);
/** The original's x that lands on the box's middle, and its floor: the bottom edge of her feet in the idle frames. */
const ANCHOR_X = 66;
const FLOOR_Y = 183;
const GROUND = 96;
/** Taubin smoothing: more rounds iron out longer stair steps; MU nearer -0.5 lets them reach longer ones. */
const ROUNDS = Number(process.env.ROUNDS ?? 300);
const MU = Number(process.env.MU ?? -0.505);
/** Where the hoodie meets ink, a turn between two straight runs this long stays sharp, as the hem's ribs do. Slime
 *  (her face, eyes and feet) and her outer outline round off everywhere. */
const CORNER_RUN = Number(process.env.CORNER ?? 4);
/** Douglas-Peucker tolerance, in box units, before the B-spline. */
const TOLERANCE = Number(process.env.TOL ?? 0.3);

// Directions on the pixel-corner lattice: right, down, left, up.
const DIRS = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

function paints(name) {
  const { width, height, data } = readPng(`${ORIGINALS}/${name}.png`);
  const W = width + 2;
  const H = height + 2;
  const L = new Uint8Array(W * H);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const hex = [0, 1, 2].map((k) => data[i + k].toString(16).padStart(2, '0')).join('');
      const paint = PAINT_OF[hex];
      if (!paint) throw new Error(`${name}: unexpected colour #${hex} at ${x},${y}`);
      L[(y + 1) * W + x + 1] = paint;
    }
  }
  return { W, H, at: (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : L[y * W + x]) };
}

/** The planar map's chains: lattice corners, with the paint on each side. */
function chainsOf({ W, H, at }) {
  // The edge leaving corner (x, y) in direction d, as [id, paint on its left-hand (cross > 0) side, paint on its right].
  const edge = (x, y, d) => {
    switch (d) {
      case 0:
        return [y * W + x, at(x, y), at(x, y - 1)];
      case 2:
        return [y * W + x - 1, at(x - 1, y - 1), at(x - 1, y)];
      case 1:
        return [W * H + y * W + x, at(x - 1, y), at(x, y)];
      default:
        return [W * H + (y - 1) * W + x, at(x, y - 1), at(x - 1, y - 1)];
    }
  };
  const exists = (x, y, d) => {
    const [, a, b] = edge(x, y, d);
    return a !== b;
  };
  const run = (x, y, d) => {
    let n = 0;
    while (exists(x + n * DIRS[d][0], y + n * DIRS[d][1], d)) n++;
    return n;
  };
  // Pixel art draws a thin diagonal line as pixels touching at their corners. Where two same-paint pixels meet
  // corner to corner, the line runs through and the other two pixels' corners are cut instead. Each cut pairs the two
  // edges round one pixel: the up and left edges round the top-left pixel, and so on.
  const AROUND = { tl: [3, 2], tr: [3, 0], bl: [2, 1], br: [0, 1] };
  const count = (x, y, paint) => {
    let n = 0;
    for (let j = y - 4; j < y + 4; j++) for (let i = x - 4; i < x + 4; i++) if (at(i, j) === paint) n++;
    return n;
  };
  const cuts = (x, y) => {
    const [tl, tr, bl, br] = [at(x - 1, y - 1), at(x, y - 1), at(x - 1, y), at(x, y)];
    if (tl === tr || tl === bl || br === tr || br === bl) return null;
    const falling = tl === br;
    const rising = tr === bl;
    if (!falling && !rising) return null;
    let joinFalling = falling;
    if (falling && rising) {
      // Two paints in a checkerboard: the line is ink, or else whichever paint is sparser round here.
      const [a, b] = [tl, tr];
      if (a === 0 || b === 0) joinFalling = a !== 0;
      else if (a === INK || b === INK) joinFalling = a === INK;
      else joinFalling = count(x, y, a) <= count(x, y, b);
    }
    return joinFalling ? [AROUND.tr, AROUND.bl] : [AROUND.tl, AROUND.br];
  };
  // Where three paints meet, or a long straight edge turns square: the ends of the chains.
  const pinned = (x, y) => {
    const ways = [0, 1, 2, 3].filter((d) => exists(x, y, d));
    if (ways.length === 4) return cuts(x, y) === null;
    if (ways.length !== 2) return ways.length > 2;
    const [a, b] = ways;
    const [, pos, neg] = edge(x, y, a);
    const seam = Math.min(pos, neg) === INK && Math.max(pos, neg) === SHADE;
    return seam && (a + b) % 2 === 1 && run(x, y, a) >= CORNER_RUN && run(x, y, b) >= CORNER_RUN;
  };
  /** Where the boundary goes on from corner (x, y), having come in heading d. */
  const onward = (x, y, d) => {
    const back = (d + 2) % 4;
    const pairs = cuts(x, y);
    if (pairs) return pairs.flatMap(([a, b]) => (a === back ? [b] : b === back ? [a] : []))[0];
    return [0, 1, 2, 3].find((n) => n !== back && exists(x, y, n));
  };
  const visited = new Set();
  const chains = [];
  let checkerboards = 0;

  const walk = (x0, y0, d0) => {
    const [, pos, neg] = edge(x0, y0, d0);
    const points = [[x0, y0]];
    let [x, y, d] = [x0, y0, d0];
    for (;;) {
      visited.add(edge(x, y, d)[0]);
      x += DIRS[d][0];
      y += DIRS[d][1];
      points.push([x, y]);
      if (pinned(x, y)) break;
      d = onward(x, y, d);
      if (visited.has(edge(x, y, d)[0])) break;
    }
    const closed = !pinned(x, y);
    chains.push({ points, closed, pos, neg });
  };

  for (let y = 0; y <= H; y++) {
    for (let x = 0; x <= W; x++) {
      if (cuts(x, y) && DIRS.every((_, d) => exists(x, y, d))) checkerboards++;
      if (!pinned(x, y)) continue;
      for (let d = 0; d < 4; d++) if (exists(x, y, d) && !visited.has(edge(x, y, d)[0])) walk(x, y, d);
    }
  }
  for (let y = 0; y <= H; y++) {
    for (let x = 0; x <= W; x++) {
      for (let d = 0; d < 4; d++) if (exists(x, y, d) && !visited.has(edge(x, y, d)[0])) walk(x, y, d);
    }
  }
  return { chains, checkerboards };
}

const area = (p) =>
  p.reduce((sum, [x, y], i) => sum + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0) / 2;

/** Edge midpoints, ironed by Taubin smoothing (which, unlike plain averaging, does not shrink shapes). Ends stay put. */
function smooth({ points, closed }) {
  const mids = points.slice(1).map(([x, y], i) => [(x + points[i][0]) / 2, (y + points[i][1]) / 2]);
  const p = closed ? mids : [points[0], ...mids, points.at(-1)];
  const n = p.length;
  if (n < 3) return p;
  const step = (factor) => {
    const moved = p.map(([x, y], i) => {
      if (!closed && (i === 0 || i === n - 1)) return [x, y];
      const [ax, ay] = p[(i - 1 + n) % n];
      const [bx, by] = p[(i + 1) % n];
      return [x + factor * ((ax + bx) / 2 - x), y + factor * ((ay + by) / 2 - y)];
    });
    moved.forEach((q, i) => (p[i] = q));
  };
  for (let r = 0; r < ROUNDS; r++) {
    step(0.5);
    step(MU);
  }
  // Smoothing still shrinks a small closed shape, such as an eye's shine: grow it back to the area it had.
  if (closed) {
    const scale = Math.sqrt(Math.abs(area(mids) / area(p)));
    if (!(scale < 100)) return mids;
    const [cx, cy] = p.reduce(([sx, sy], [x, y]) => [sx + x / n, sy + y / n], [0, 0]);
    return p.map(([x, y]) => [cx + (x - cx) * scale, cy + (y - cy) * scale]);
  }
  return p;
}

const toBox = ([x, y]) => [(x - 1 - ANCHOR_X) * SCALE + 50, (y - 1 - FLOOR_Y) * SCALE + GROUND];

function simplify(p, tolerance) {
  if (p.length < 3) return p;
  const [ax, ay] = p[0];
  const [bx, by] = p.at(-1);
  const length = Math.hypot(bx - ax, by - ay);
  let far = 0;
  let index = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const [x, y] = p[i];
    const distance =
      length === 0 ? Math.hypot(x - ax, y - ay) : Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / length;
    if (distance > far) [far, index] = [distance, i];
  }
  if (far <= tolerance) return [p[0], p.at(-1)];
  return [...simplify(p.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(p.slice(index), tolerance)];
}

// Points are kept in tenths of a unit, so B-spline midpoints are exact and SVG's T reflections land on the vertices.
const tenths = ([x, y]) => [Math.round(x * 10), Math.round(y * 10)];
const num = (t) => String(Math.round(t * 10) / 100);
const pt = ([x, y]) => `${num(x)} ${num(y)}`;
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** An open chain from its first vertex, as a clamped quadratic B-spline: the current point is already v[0]. */
function openSpline(v) {
  const n = v.length - 1;
  if (n === 1) return `L${pt(v[1])}`;
  if (n === 2) return `Q${pt(v[1])} ${pt(v[2])}`;
  let d = `Q${pt(v[1])} ${pt(mid(v[1], v[2]))}`;
  for (let i = 2; i < n - 1; i++) d += `T${pt(mid(v[i], v[i + 1]))}`;
  return `${d}T${pt(v[n])}`;
}

/** A closed loop of vertices as a periodic quadratic B-spline. */
function closedSpline(v) {
  const n = v.length;
  const start = mid(v[n - 1], v[0]);
  let d = `M${pt(start)}Q${pt(v[0])} ${pt(mid(v[0], v[1]))}`;
  for (let i = 1; i < n; i++) d += `T${pt(mid(v[i], v[(i + 1) % n]))}`;
  return `${d}Z`;
}

/** Splits a closed ring at its two farthest-apart points so Douglas-Peucker has ends to keep. */
function simplifyClosed(p, tolerance) {
  let far = 0;
  let index = 0;
  for (let i = 1; i < p.length; i++) {
    const distance = Math.hypot(p[i][0] - p[0][0], p[i][1] - p[0][1]);
    if (distance > far) [far, index] = [distance, i];
  }
  const a = simplify(p.slice(0, index + 1), tolerance);
  const b = simplify([...p.slice(index), p[0]], tolerance);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

function trace(name) {
  const { chains, checkerboards } = chainsOf(paints(name));
  const curves = chains.map((chain) => {
    const box = smooth(chain).map(toBox);
    const vertices = (chain.closed ? simplifyClosed(box, TOLERANCE) : simplify(box, TOLERANCE)).map(tenths);
    return { ...chain, vertices };
  });
  const layers = {};
  for (const [paint, key] of LAYERS) {
    const loops = [];
    const open = new Map();
    for (const curve of curves) {
      const inside = curve.pos >= paint;
      if (inside === curve.neg >= paint) continue;
      const vertices = inside ? curve.vertices : [...curve.vertices].reverse();
      if (curve.closed) {
        loops.push(vertices.length >= 3 ? closedSpline(vertices) : '');
        continue;
      }
      const ends = inside ? [curve.points[0], curve.points.at(-1)] : [curve.points.at(-1), curve.points[0]];
      const from = ends[0].join();
      open.set(from, [...(open.get(from) ?? []), { vertices, to: ends[1].join() }]);
    }
    // Join the open chains end to start into loops. Any pairing at a corner fills the same area.
    for (const [start] of open) {
      while (open.get(start)?.length) {
        let at = start;
        let d = '';
        let first = true;
        for (;;) {
          const next = open.get(at)?.pop();
          if (!next) throw new Error(`${name}: ${key} loop broke at ${at}`);
          if (first) d += `M${pt(next.vertices[0])}`;
          first = false;
          d += openSpline(next.vertices);
          at = next.to;
          if (at === start) break;
        }
        loops.push(`${d}Z`);
      }
    }
    layers[key] = loops.join('');
  }
  // A quadratic B-spline stays inside its vertices' hull, so their extent bounds what is painted.
  const all = curves.flatMap((curve) => curve.vertices);
  const xs = all.map(([x]) => x / 10);
  const ys = all.map(([, y]) => y / 10);
  const bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  if (bounds[0] < 0 || bounds[1] < 0 || bounds[2] > 100 || bounds[3] > 100) throw new Error(`${name} leaves the box`);
  return { layers, checkerboards, bounds };
}

const frames = Object.entries(SOURCES).map(([pose, names]) => {
  const traced = names.map((name) => {
    const { layers, checkerboards, bounds } = trace(name);
    const size = Object.values(layers).reduce((n, d) => n + d.length, 0);
    console.error(`${name}: ${size} chars, ${checkerboards} diagonal joins, bounds ${bounds.join(' ')}`);
    return `    // ${name}\n    { ink: '${layers.ink}', shade: '${layers.shade}', body: '${layers.body}' },`;
  });
  return `  ${pose}: [\n${traced.join('\n')}\n  ],`;
});

const source = `// The Slirdy: the owner's own pixel-art slime girl from rpi_vpet, a nerdy slime in an oversized hoodie, traced from
// her original 188-pixel frames (named beside each frame) and smoothed. Generated by scripts/trace-slirdy/trace.mjs,
// which reads those frames, splits them into ink, shade and body, traces and smooths each paint's outline, and
// rewrites this file: change the script and rerun it rather than editing these paths.

import type { DrawingProps, PetPose } from './parts';

/** One frame as three stacked paints: ink outlines and eyes, then the hoodie and her hair, then her face and feet. */
interface Traced {
  ink: string;
  shade: string;
  body: string;
}

const FRAMES: Readonly<Record<PetPose, readonly [Traced, Traced]>> = {
${frames.join('\n')}
};

export function Slirdy({ pose, frame, paint }: DrawingProps) {
  const { ink, shade, body } = FRAMES[pose][frame];
  return (
    <g>
      <path d={ink} fill={paint.ink} />
      <path d={shade} fill={paint.shade} />
      <path d={body} fill={paint.body} />
    </g>
  );
}
`;
// Formatted before it is written, in one write, so a dev server watching the file never sees half of it.
const formatted = execFileSync(`${REPO}/node_modules/.bin/prettier`, ['--stdin-filepath', out], {
  cwd: REPO,
  input: source,
  encoding: 'utf8',
});
writeFileSync(out, formatted);
console.error(`${out}: ${formatted.length} chars`);
