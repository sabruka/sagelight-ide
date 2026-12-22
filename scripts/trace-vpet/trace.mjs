// Traces a VPet's pixel frames from rpi_vpet into smooth SVG paths and writes its drawing from them.
//
//   node scripts/trace-vpet/trace.mjs <id> [--from <rpi_vpet>/pets/<id>.json]
//
// It reads ./pets/<id>.json, a copy of the pet's rpi_vpet file holding only the frames traced here (the others null),
// and writes src/renderer/features/pet/<id>.tsx, formatted. --from refreshes that copy from rpi_vpet first.
//
// 1. Each of the pet's five bitmap layers is one paint: primary main, secondary light, tertiary ink, quaternary shade,
//    quinary shine. A cell takes the paint of the highest layer filling it, as rpi_vpet draws them.
// 2. The edges between cells of different paints form a planar map. Its chains, the runs of edge between two corners
//    where three or more paints meet, are smoothed once each with those corners pinned, so a boundary shared by two
//    layers is the same curve in both and no seam opens between them.
// 3. Each paint's path is everything painted it or a paint stacked above it (ink, main, light, shade, shine, as
//    traced.tsx stacks them), so the paths stack without gaps. Its outline is the chains that cross it, joined into
//    loops and written as quadratic B-splines.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO = join(import.meta.dirname, '..', '..');

/** Which original frames each pose's two frames trace, as `<animation>_<index>`. A pet may override any pose. */
const SOURCES = {
  idle: ['default_0', 'default_1'],
  move: ['walk_0', 'walk_1'],
  play: ['playing_0', 'playing_1'],
  sleep: ['sleeping_0', 'sleeping_1'],
};

/** The pets traced so far: what the drawing's header says of them, and the frames they trace instead of SOURCES'. */
const PETS = {
  slirdy: {
    about: "the owner's nerdy slime girl in an oversized hoodie",
    // Her default_1 barely moves; default_2 bobs down.
    sources: { idle: ['default_0', 'default_2'] },
  },
  slosslady: {
    about: 'the slime girl in a navy suit, arms crossed, short pink hair, on heels',
    // Her playing_0 and playing_1 differ by a hair; playing_2 and playing_7 lunge two cells apart.
    sources: { play: ['playing_2', 'playing_7'] },
  },
};

// The paints, numbered in the order they stack: a paint's path covers every cell of that number or higher.
const INK = 1;
const MAIN = 2;
const SHINE = 5;
const STACK = ['ink', 'main', 'light', 'shade', 'shine'];
/** rpi_vpet's layers, in the order it draws them, and the paint each becomes. */
const LAYERS = [
  ['primary', MAIN],
  ['secondary', 3],
  ['tertiary', INK],
  ['quaternary', 4],
  ['quinary', 5],
];

/** The most box units an original cell takes: the Slirdy's, so the pets traced so far keep her size. */
const MAX_SCALE = 0.66;
/** How many cells deep the ink ring round a shine-only effect is. */
const EFFECT_RING = 2;
/** Box units kept clear round every traced frame. */
const MARGIN = 1;
const GROUND = 96;
/** Taubin smoothing: more rounds iron out longer stair steps; MU nearer -0.5 lets them reach longer ones. */
const ROUNDS = Number(process.env.ROUNDS ?? 300);
const MU = Number(process.env.MU ?? -0.505);
/** An effect is a small glyph: a few rounds round off its stair steps and keep its shape. */
const EFFECT_ROUNDS = Number(process.env.EFFECT_ROUNDS ?? 3);
/** Where main meets ink, a turn between two straight runs this long stays sharp, as a hem's ribs and a lapel's points
 *  do. Every other paint, and the outer outline, rounds off everywhere. */
const CORNER_RUN = Number(process.env.CORNER ?? 4);
/** Douglas-Peucker tolerance, in box units, before the B-spline. */
const TOLERANCE = Number(process.env.TOL ?? 0.3);

// Directions on the cell-corner lattice: right, down, left, up.
const DIRS = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
/** The two cells either side of the edge leaving a corner in each direction, as offsets: [x, y, x, y]. */
const SIDES = [
  [0, -1, 0, 0],
  [-1, 0, 0, 0],
  [-1, -1, -1, 0],
  [-1, -1, 0, -1],
];

const args = process.argv.slice(2);
const id = args[0];
if (!PETS[id]) throw new Error(`usage: trace.mjs <${Object.keys(PETS).join('|')}> [--from <rpi_vpet pet json>]`);
const sources = { ...SOURCES, ...PETS[id].sources };
const copy = join(import.meta.dirname, 'pets', `${id}.json`);
const out = join(REPO, 'src', 'renderer', 'features', 'pet', `${id}.tsx`);

/** Formats a file the way the repo's prettier does, so it is written once, whole, and a dev server never sees half. */
const prettier = (path, source) =>
  execFileSync(join(REPO, 'node_modules', '.bin', 'prettier'), ['--stdin-filepath', path], {
    cwd: REPO,
    input: source,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });

const fromAt = args.indexOf('--from');
if (fromAt !== -1) {
  // Keep the pet's colours and the traced frames, in their places, so `default_2` is still index 2.
  const { uid, render } = JSON.parse(readFileSync(args[fromAt + 1], 'utf8'));
  const wanted = new Set(Object.values(sources).flat());
  const bitmaps = Object.fromEntries(LAYERS.map(([layer]) => [layer, render.bitmaps[layer]]));
  for (const name of [...wanted].sort()) {
    const [, animation] = /^(.*)_\d+$/.exec(name);
    bitmaps[animation] = render.bitmaps[animation].map((frame, i) => (wanted.has(`${animation}_${i}`) ? frame : null));
  }
  writeFileSync(copy, prettier(copy, JSON.stringify({ uid, render: { type: render.type, bitmaps } })));
  console.error(`${copy}: copied ${wanted.size} frames`);
}

const { bitmaps } = JSON.parse(readFileSync(copy, 'utf8')).render;

/** A frame's cells as paints, with a blank border a cell wide. */
function paints(name) {
  const [, animation, index] = /^(.*)_(\d+)$/.exec(name);
  const frame = bitmaps[animation]?.[Number(index)];
  if (!frame) throw new Error(`${id}: no frame ${name} in ${copy}`);
  const size = frame.tertiary_cells.length;
  const W = size + 2;
  const H = size + 2;
  const L = new Uint8Array(W * H);
  for (const [layer, paint] of LAYERS) {
    const rows = frame[`${layer}_cells`] ?? [];
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) if (row[x] === 'X' || row[x] === 1) L[(y + 1) * W + x + 1] = paint;
    });
  }
  const effect = outlineEffects(L, W, H);
  const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
  return {
    W,
    H,
    at: (x, y) => (inside(x, y) ? L[y * W + x] : 0),
    effect: (x, y) => inside(x, y) && effect[y * W + x] === 1,
  };
}

/**
 * rpi_vpet leaves an effect drawn in shine alone, such as a sleeper's Z, without ink, as it is shown on a dark screen.
 * Sagelight shows pets on light floors too, so each such shape, touching no other paint, gets an ink ring
 * EFFECT_RING cells deep. Returns which cells are an effect or its ring.
 */
function outlineEffects(L, W, H) {
  const seen = new Uint8Array(W * H);
  const effect = new Uint8Array(W * H);
  const around = (i) => [-W - 1, -W, -W + 1, -1, 1, W - 1, W, W + 1].map((d) => i + d);
  for (let start = 0; start < W * H; start++) {
    if (!L[start] || seen[start]) continue;
    const shape = [start];
    seen[start] = 1;
    for (let k = 0; k < shape.length; k++) {
      for (const j of around(shape[k])) {
        if (!L[j] || seen[j]) continue;
        seen[j] = 1;
        shape.push(j);
      }
    }
    if (shape.some((i) => L[i] !== SHINE)) continue;
    for (const i of shape) effect[i] = 1;
    let edge = shape;
    for (let ring = 0; ring < EFFECT_RING; ring++) {
      edge = [...new Set(edge.flatMap(around))].filter(
        (j) => j > W && j < W * (H - 1) && j % W && j % W < W - 1 && !L[j],
      );
      for (const j of edge) {
        L[j] = INK;
        effect[j] = 1;
      }
    }
  }
  return effect;
}

/** The painted cells' extent, in the frame's own cells: [left, top, right, bottom], right and bottom exclusive. */
function extent({ W, H, at }) {
  let [left, top, right, bottom] = [W, H, 0, 0];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (at(x, y)) [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x + 1), y + 1];
  return [left - 1, top - 1, right - 1, bottom - 1];
}

/** The planar map's chains: lattice corners, with the paint on each side. */
function chainsOf({ W, H, at, effect }) {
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
  // Pixel art draws a thin diagonal line as cells touching at their corners. Where two same-paint cells meet corner to
  // corner, the line runs through and the other two cells' corners are cut instead. Each cut pairs the two edges round
  // one cell: the up and left edges round the top-left cell, and so on.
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
  // Where three paints meet, or a long straight seam of main and ink turns square: the ends of the chains.
  const pinned = (x, y) => {
    const ways = [0, 1, 2, 3].filter((d) => exists(x, y, d));
    if (ways.length === 4) return cuts(x, y) === null;
    if (ways.length !== 2) return ways.length > 2;
    const [a, b] = ways;
    const [, pos, neg] = edge(x, y, a);
    const seam = Math.min(pos, neg) === INK && Math.max(pos, neg) === MAIN;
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
    // The chain is an effect's when a cell either side of its first edge is.
    const [ax, ay, bx, by] = SIDES[d0].map((n, i) => n + (i % 2 ? y0 : x0));
    chains.push({ points, closed, pos, neg, effect: effect(ax, ay) || effect(bx, by) });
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
function smooth({ points, closed, effect }) {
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
  for (let r = 0; r < (effect ? EFFECT_ROUNDS : ROUNDS); r++) {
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

function trace(name, cells, toBox) {
  const { chains, checkerboards } = chainsOf(cells);
  const curves = chains.map((chain) => {
    const box = smooth(chain).map(toBox);
    const vertices = (chain.closed ? simplifyClosed(box, TOLERANCE) : simplify(box, TOLERANCE)).map(tenths);
    return { ...chain, vertices };
  });
  const layers = {};
  STACK.forEach((key, i) => {
    const paint = i + 1;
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
  });
  // A quadratic B-spline stays inside its vertices' hull, so their extent bounds what is painted.
  const all = curves.flatMap((curve) => curve.vertices);
  const xs = all.map(([x]) => x / 10);
  const ys = all.map(([, y]) => y / 10);
  const bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  if (bounds[0] < 0 || bounds[1] < 0 || bounds[2] > 100 || bounds[3] > 100) throw new Error(`${name} leaves the box`);
  return { layers, checkerboards, bounds };
}

// One placement for every frame, so a bob or a hop in the originals carries over. default_0 stands with its middle on
// the box's and its feet on GROUND; the scale is the largest, up to MAX_SCALE, that keeps every traced frame inside.
const frames = Object.fromEntries(Object.values(sources).flatMap((names) => names.map((name) => [name, paints(name)])));
const [left, , right, floor] = extent(frames.default_0);
const anchor = (left + right) / 2;
const fits = Object.values(frames).flatMap((cells) => {
  const [x0, y0, x1, y1] = extent(cells);
  return [
    (50 - MARGIN) / (anchor - x0),
    (50 - MARGIN) / (x1 - anchor),
    (GROUND - MARGIN) / (floor - y0),
    y1 > floor ? (100 - MARGIN - GROUND) / (y1 - floor) : Infinity,
  ];
});
const scale = Math.floor(Math.min(MAX_SCALE, ...fits) * 100) / 100;
// The lattice counts the blank border, so a cell's corner x is one more than its column.
const toBox = ([x, y]) => [(x - 1 - anchor) * scale + 50, (y - 1 - floor) * scale + GROUND];
console.error(`${id}: ${scale} units a cell, column ${anchor} on the middle, row ${floor} on the ground`);

const poses = Object.entries(sources).map(([pose, names]) => {
  const traced = names.map((name) => {
    const { layers, checkerboards, bounds } = trace(name, frames[name], toBox);
    const size = Object.values(layers).reduce((n, d) => n + d.length, 0);
    console.error(`${name}: ${size} chars, ${checkerboards} diagonal joins, bounds ${bounds.join(' ')}`);
    return `    // ${name}\n    { ${STACK.map((key) => `${key}: '${layers[key]}'`).join(', ')} },`;
  });
  return `  ${pose}: [\n${traced.join('\n')}\n  ],`;
});

const name = id[0].toUpperCase() + id.slice(1);
const source = `// The ${name}: ${PETS[id].about}, from rpi_vpet. Its pixel frames (named beside each frame), traced and smoothed by
// scripts/trace-vpet/trace.mjs, which rewrites this file: change the script and rerun it rather than editing these
// paths.

import { tracedPet } from './traced';

export const ${name} = tracedPet({
${poses.join('\n')}
});
`;
writeFileSync(out, prettier(out, source));
console.error(`${out}: written`);
