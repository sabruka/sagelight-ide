// Serves the renderer alone, in a normal browser tab, backed by the in-memory fake API.
// Usage and scenarios: README.md in this folder.

import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const renderer = resolve(import.meta.dirname, '..');

/** The Electron CSP blocks the dev server's inline scripts; the fake page has no IPC to protect. */
const dropCsp = {
  name: 'sagelight-fake-drop-csp',
  transformIndexHtml: (html) => html.replace(/<meta\s+http-equiv="Content-Security-Policy"[^>]*>/, ''),
};

export default defineConfig({
  root: renderer,
  resolve: { alias: { '@shared': resolve(renderer, '../shared') } },
  plugins: [react(), tailwindcss(), dropCsp],
  define: { 'import.meta.env.VITE_FAKE_API': JSON.stringify('1') },
  server: { port: 5199, open: false },
  preview: { port: 5199, open: false },
  build: { outDir: resolve(renderer, '../../out/renderer-fake'), emptyOutDir: true },
});
