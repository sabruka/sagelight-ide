import { defineConfig } from '@playwright/test';

// Electron mode: specs launch the built app with `_electron.launch`, so no browsers are installed.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
});
