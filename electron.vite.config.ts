import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
// npm skips postinstall under `ignore-scripts`, so every build and test run re-applies the node-pty fix.
import './scripts/fix-node-pty.mjs';

const alias = { '@shared': resolve(import.meta.dirname, 'src/shared') };

export default defineConfig({
  // Main is ESM. Every package in `dependencies` stays external (electron-vite's default), so
  // native addons and the Agent SDK load from node_modules at runtime instead of being bundled.
  main: {
    resolve: { alias },
  },
  // A sandboxed preload must be a single CommonJS file that requires nothing but `electron`.
  preload: {
    resolve: { alias },
    build: {
      externalizeDeps: false,
      rolldownOptions: {
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    resolve: { alias },
    plugins: [react(), tailwindcss()],
  },
});
