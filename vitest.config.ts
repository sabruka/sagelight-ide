import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@shared': resolve(import.meta.dirname, 'src/shared') } },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
    // CSS imports are blanked in tests, except a `?raw` read: the theme tests check the token values themselves.
    css: { include: [/\.css\?raw$/] },
  },
});
