import { defineConfig } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

// Every spec launches Electron with `...process.env`, so this keeps test windows hidden and out of the owner's way.
// Set SAGELIGHT_BACKGROUND=0 explicitly to watch a run.
process.env.SAGELIGHT_BACKGROUND ??= '1';

// Every spec spreads `...process.env` into the app, so these isolate all of them from the owner's machine:
// - a bare /bin/sh and an empty HOME: the owner's login profile can start logins (AWS SSO opened a browser once);
// - a fake `claude`, `gh` and `herdr-app` first on PATH, and SAGELIGHT_CLAUDE=off: nothing in a test launches real Claude, runs
//   the owner's hooks, bills, or calls GitHub;
// - no parent Claude Code session markers.
// Specs that need the real machine (the opt-in live spec) read SAGELIGHT_REAL_PATH and SAGELIGHT_REAL_HOME.
if (!process.env.SAGELIGHT_REAL_PATH) {
  // One sandbox per checkout, so runs in two worktrees at once never rewrite each other's fakes.
  const checkout = createHash('sha256')
    .update(import.meta.dirname)
    .digest('hex')
    .slice(0, 8);
  const sandbox = join(tmpdir(), `sagelight-e2e-sandbox-${checkout}`);
  const bin = join(sandbox, 'bin');
  mkdirSync(join(sandbox, 'home'), { recursive: true });
  mkdirSync(bin, { recursive: true });
  // Prerequisites ask `claude --version` and `claude auth status`; anything else is a session that waits.
  writeFileSync(
    join(bin, 'claude'),
    [
      '#!/bin/sh',
      'case "$1" in',
      '  --version) echo "9.9.9 (Claude Code)"; exit 0;;',
      '  auth) echo \'{"loggedIn":true}\'; exit 0;;',
      'esac',
      'echo "fake-claude $*"',
      'exec sleep 600',
      '',
    ].join('\n'),
    { mode: 0o755 },
  );
  // Every launch runs a free GitHub refresh at startup. `gh api` answers offline: with the file named by
  // SAGELIGHT_FAKE_GH_FIXTURE, else an empty result; a query for PRs' comments, with the file named by
  // SAGELIGHT_FAKE_GH_COMMENTS, else none. `gh pr` (merge) always succeeds without touching GitHub.
  // With SAGELIGHT_FAKE_GH_LOG set, each call appends its argv to that file as one line.
  writeFileSync(
    join(bin, 'gh'),
    [
      '#!/bin/sh',
      'if [ -n "$SAGELIGHT_FAKE_GH_LOG" ]; then { printf "%s" "$*" | tr "\\n" " "; echo; } >> "$SAGELIGHT_FAKE_GH_LOG"; fi',
      'case "$*" in',
      '  "api "*"fragment comments on PullRequest"*)',
      '    if [ -n "$SAGELIGHT_FAKE_GH_COMMENTS" ]; then exec cat "$SAGELIGHT_FAKE_GH_COMMENTS"; fi',
      '    echo \'{"data":{}}\'; exit 0;;',
      'esac',
      'case "$1" in',
      '  auth) echo "Logged in (fake)"; exit 0;;',
      '  pr) echo "Merged (fake)"; exit 0;;',
      '  api) if [ -n "$SAGELIGHT_FAKE_GH_FIXTURE" ]; then exec cat "$SAGELIGHT_FAKE_GH_FIXTURE"; fi;;',
      'esac',
      'echo \'{"data":{}}\'',
      '',
    ].join('\n'),
    { mode: 0o755 },
  );

  // Resume asks `herdr-app ls` which Spaces run Claude, in background mode too. The fake answers with the file named by
  // SAGELIGHT_FAKE_HERDR_LS, else no Spaces. Commands that change Herdr are only recorded in background mode.
  writeFileSync(
    join(bin, 'herdr-app'),
    [
      '#!/bin/sh',
      'if [ "$1" = ls ] && [ -n "$SAGELIGHT_FAKE_HERDR_LS" ] && [ -f "$SAGELIGHT_FAKE_HERDR_LS" ]; then',
      '  exec cat "$SAGELIGHT_FAKE_HERDR_LS"',
      'fi',
      'echo \'{"spaces":[]}\'',
      '',
    ].join('\n'),
    { mode: 0o755 },
  );

  process.env.SAGELIGHT_REAL_PATH = process.env.PATH ?? '';
  process.env.SAGELIGHT_REAL_HOME = process.env.HOME ?? '';
  process.env.PATH = `${bin}${delimiter}${process.env.PATH ?? ''}`;
  process.env.HOME = join(sandbox, 'home');
  process.env.SHELL = '/bin/sh';
  // The SDK runs its bundled Claude binary, bypassing the fake on PATH; refreshes in tests must never start Claude.
  process.env.SAGELIGHT_CLAUDE ??= 'off';
  // Copy Review Request Message and Mark Ready copy to this file, never to the owner's clipboard.
  process.env.SAGELIGHT_FAKE_CLIPBOARD ??= join(sandbox, 'clipboard.json');
  // Workspace Maintenance lists and clears this folder, never the owner's Claude temp folder.
  process.env.SAGELIGHT_CLAUDE_TMP ??= join(sandbox, 'claude-tmp');
  // `docker system df` answers from SAGELIGHT_FAKE_DOCKER_DF, else Docker is not running; `docker image prune` frees
  // nothing real. With SAGELIGHT_FAKE_DOCKER_LOG set, each call appends its argv to that file.
  writeFileSync(
    join(bin, 'docker'),
    [
      '#!/bin/sh',
      'if [ -n "$SAGELIGHT_FAKE_DOCKER_LOG" ]; then echo "$*" >> "$SAGELIGHT_FAKE_DOCKER_LOG"; fi',
      'case "$1" in',
      '  system) if [ -n "$SAGELIGHT_FAKE_DOCKER_DF" ]; then exec cat "$SAGELIGHT_FAKE_DOCKER_DF"; fi',
      '    echo "Cannot connect to the Docker daemon (fake)." >&2; exit 1;;',
      '  image) echo "Total reclaimed space: 1.5GB"; exit 0;;',
      'esac',
      'exit 1',
      '',
    ].join('\n'),
    { mode: 0o755 },
  );
  // Close Ticket as Won't Do records here instead of writing to Jira.
  process.env.SAGELIGHT_FAKE_JIRA_WRITES ??= join(sandbox, 'jira-writes.jsonl');
  for (const key of Object.keys(process.env)) if (/^(CLAUDECODE|CLAUDE_CODE_.*)$/.test(key)) delete process.env[key];
}

// Electron mode: specs launch the built app with `_electron.launch`, so no browsers are installed.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
});
