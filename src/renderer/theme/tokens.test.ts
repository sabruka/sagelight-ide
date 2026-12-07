import { describe, expect, it } from 'vitest';

/** Every renderer source except tests and the dev fake. */
const SOURCES = import.meta.glob<string>(['../**/*.{ts,tsx}', '!../**/*.test.ts', '!../dev/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** A Tailwind palette colour in a class (`bg-rose-500`, `ring-white/10`). Themes cannot restyle those. */
const RAW_PALETTE =
  /\b(?:bg|text|border|ring|outline|divide|fill|stroke|caret|accent|decoration|placeholder|from|via|to)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|black|white)\b/g;

describe('renderer colours', () => {
  it('come from semantic tokens, so every theme can restyle them', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(40);
    const offenders = Object.entries(SOURCES).flatMap(([path, source]) =>
      [...source.matchAll(RAW_PALETTE)].map((match) => `${path}: ${match[0]}`),
    );

    expect(offenders).toEqual([]);
  });
});
