import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
// npm skips postinstall under `ignore-scripts`, so every build and test run re-applies the node-pty fix.
import './scripts/fix-node-pty.mjs';

export default defineConfig({
  resolve: { alias: { '@shared': resolve(import.meta.dirname, 'src/shared') } },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
    // CSS imports are blanked in tests, except a `?raw` read: the theme tests check the token values themselves.
    css: { include: [/\.css\?raw$/] },
  },
});
