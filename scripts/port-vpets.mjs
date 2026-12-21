#!/usr/bin/env node
// Ports the VPets of rpi_vpet (pets/<uid>.json, layered bitmaps) to one PNG per frame, named
// <VPET>_<ACTION>_<FRAME>.png, the format Sagelight reads from resources/pets and from the owner's own pets folder.
//
// Usage: node scripts/port-vpets.mjs <rpi_vpet>/pets [out-dir, default resources/pets]

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const LAYERS = ['primary', 'secondary', 'tertiary', 'quaternary', 'quinary'];
const COLOURS = new Set(LAYERS);

const [from, out = 'resources/pets'] = process.argv.slice(2);
if (!from) {
  console.error('Usage: node scripts/port-vpets.mjs <rpi_vpet>/pets [out-dir]');
  process.exit(1);
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}
/** An RGBA PNG of `size`×`size`. */
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const hex = (colour) => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
const filled = (row, x) => (typeof row === 'string' ? row[x] === 'X' : row[x] === 1);

/** A frame's layers drawn in order, each on top of the last, at the grid's own size. */
function frame(bitmaps, cells) {
  const grid = LAYERS.map((layer) => cells[`${layer}_cells`]).find((rows) => rows?.length);
  if (!grid) return null;
  const size = grid.length;
  const rgba = Buffer.alloc(size * size * 4);
  for (const layer of LAYERS) {
    const rows = cells[`${layer}_cells`];
    if (!rows?.length || !bitmaps[layer]) continue;
    const [r, g, b] = hex(bitmaps[layer]);
    rows.forEach((row, y) => {
      for (let x = 0; x < size; x++) if (filled(row, x)) rgba.set([r, g, b, 255], (y * size + x) * 4);
    });
  }
  return png(size, rgba);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
let pets = 0;
let frames = 0;
for (const file of readdirSync(from)
  .filter((name) => name.endsWith('.json'))
  .sort()) {
  const pet = JSON.parse(readFileSync(join(from, file), 'utf8'));
  if (pet.render?.type !== 'bitmap' || pet.preview_of) continue;
  const { bitmaps } = pet.render;
  const dir = join(out, pet.uid);
  mkdirSync(dir, { recursive: true });
  for (const [action, list] of Object.entries(bitmaps)) {
    if (COLOURS.has(action) || !Array.isArray(list)) continue;
    list.forEach((cells, index) => {
      const image = frame(bitmaps, cells);
      if (!image) return;
      writeFileSync(join(dir, `${pet.uid}_${action}_${index}.png`), image);
      frames += 1;
    });
  }
  pets += 1;
}
console.log(`Ported ${pets} VPets, ${frames} frames, to ${out}`);
