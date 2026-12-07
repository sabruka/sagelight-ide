// better-sqlite3 and node-pty are Node-API addons that ship prebuilt binaries for Electron's
// platforms, so no Electron rebuild is needed. node-pty's npm tarball, however, drops the exec
// bit on its macOS `spawn-helper`, and every pty spawn then fails with "posix_spawnp failed".
// Runs as `postinstall`, and on import from electron.vite.config.ts and vitest.config.ts.
import { chmodSync, existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const prebuilds = join(dirname(createRequire(import.meta.url).resolve('node-pty/package.json')), 'prebuilds');

if (existsSync(prebuilds)) {
  for (const dir of readdirSync(prebuilds)) {
    const helper = join(prebuilds, dir, 'spawn-helper');
    if (existsSync(helper)) chmodSync(helper, 0o755);
  }
}
