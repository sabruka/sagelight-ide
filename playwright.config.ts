import { defineConfig } from '@playwright/test';

// Every spec launches Electron with `...process.env`, so this keeps test windows hidden and out of the owner's way.
// Set SAGELIGHT_BACKGROUND=0 explicitly to watch a run.
process.env.SAGELIGHT_BACKGROUND ??= '1';

// Electron mode: specs launch the built app with `_electron.launch`, so no browsers are installed.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
});
