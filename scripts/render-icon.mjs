// Renders the app icon from resources/icon.svg with headless Chromium (no window, no focus change):
// the glyph at 80% of a light sage plate, on the macOS icon grid (an 824px rounded square in 1024px).
// The bare glyph is dark green on transparent and vanishes on a dark Dock; the plate keeps it readable everywhere.
// Writes build/icon.png (electron-builder makes the .icns and .ico from it) and resources/icon.png (the runtime icon).
// Usage: node scripts/render-icon.mjs

import { copyFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const root = resolve(import.meta.dirname, '..');
const SIZE = 1024;
const PLATE = { inset: 100, size: 824, radius: 185 };
const GLYPH_SHARE = 0.8;

const source = readFileSync(resolve(root, 'resources/icon.svg'), 'utf8');
const viewBox = /viewBox="([^"]+)"/.exec(source)?.[1];
const glyph = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(source)?.[1];
if (!viewBox || !glyph) throw new Error('resources/icon.svg needs a viewBox and content');

const page = `<!doctype html>
<style>html, body { margin: 0; background: transparent; }</style>
<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
  <defs>
    <linearGradient id="sage" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#e3eedd" />
      <stop offset="1" stop-color="#c3d8bc" />
    </linearGradient>
    <filter id="lift" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity="0.28" />
    </filter>
  </defs>
  <rect x="${PLATE.inset}" y="${PLATE.inset}" width="${PLATE.size}" height="${PLATE.size}" rx="${PLATE.radius}"
    fill="url(#sage)" filter="url(#lift)" />
  <svg id="glyph" viewBox="${viewBox}" overflow="visible"><g>${glyph}</g></svg>
</svg>`;

const browser = await chromium.launch({ headless: true });
try {
  const tab = await browser.newPage({ viewport: { width: SIZE, height: SIZE }, deviceScaleFactor: 1 });
  await tab.setContent(page);
  // Fit the glyph's drawn bounds, not its canvas, to the plate: centred, its longer side at GLYPH_SHARE of the plate.
  await tab.locator('#glyph').evaluate(
    (svg, { size, plate, share }) => {
      const box = svg.firstElementChild.getBBox(); // in viewBox units
      const [minX, minY, width, height] = svg
        .getAttribute('viewBox')
        .split(/[\s,]+/)
        .map(Number);
      const px = (plate.size * share) / Math.max(box.width, box.height); // pixels per viewBox unit
      svg.setAttribute('width', String(width * px));
      svg.setAttribute('height', String(height * px));
      svg.setAttribute('x', String(size / 2 - (box.x - minX + box.width / 2) * px));
      svg.setAttribute('y', String(size / 2 - (box.y - minY + box.height / 2) * px));
    },
    { size: SIZE, plate: PLATE, share: GLYPH_SHARE },
  );
  const out = resolve(root, 'build/icon.png');
  await tab.screenshot({ path: out, omitBackground: true });
  copyFileSync(out, resolve(root, 'resources/icon.png'));
  console.log('wrote build/icon.png and resources/icon.png');
} finally {
  await browser.close();
}
