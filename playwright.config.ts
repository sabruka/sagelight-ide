import { defineConfig } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

// Every spec launches Electron with `...process.env`, so this keeps test windows hidden and out of the owner's way.
// Set SAGELIGHT_BACKGROUND=0 explicitly to watch a run.
process.env.SAGELIGHT_BACKGROUND ??= '1';

// Every spec spreads `...process.env` into the app, so these isolate all of them from the owner's machine:
// - a bare /bin/sh and an empty HOME: the owner's login profile can start logins (AWS SSO opened a browser once);
// - a fake `claude` first on PATH: buttons that start Claude must not launch the real one, run its hooks, or bill;
// - no parent Claude Code session markers.
// Specs that need the real machine (the opt-in live spec) read SAGELIGHT_REAL_PATH and SAGELIGHT_REAL_HOME.
if (!process.env.SAGELIGHT_REAL_PATH) {
  const sandbox = join(tmpdir(), 'sagelight-e2e-sandbox');
  const bin = join(sandbox, 'bin');
  mkdirSync(join(sandbox, 'home'), { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "fake-claude $*"\nexec sleep 600\n', { mode: 0o755 });

  process.env.SAGELIGHT_REAL_PATH = process.env.PATH ?? '';
  process.env.SAGELIGHT_REAL_HOME = process.env.HOME ?? '';
  process.env.PATH = `${bin}${delimiter}${process.env.PATH ?? ''}`;
  process.env.HOME = join(sandbox, 'home');
  process.env.SHELL = '/bin/sh';
  for (const key of Object.keys(process.env)) if (/^(CLAUDECODE|CLAUDE_CODE_.*)$/.test(key)) delete process.env[key];
}

// Electron mode: specs launch the built app with `_electron.launch`, so no browsers are installed.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
});
