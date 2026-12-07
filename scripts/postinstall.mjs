// better-sqlite3 and node-pty are Node-API addons that ship prebuilt binaries for Electron's
// platforms, so no Electron rebuild is needed. node-pty's npm tarball, however, drops the exec
// bit on its macOS `spawn-helper`, and every pty spawn then fails with "posix_spawnp failed".
import { chmodSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const prebuilds = join(import.meta.dirname, '..', 'node_modules', 'node-pty', 'prebuilds');

if (existsSync(prebuilds)) {
  for (const dir of readdirSync(prebuilds)) {
    const helper = join(prebuilds, dir, 'spawn-helper');
    if (existsSync(helper)) chmodSync(helper, 0o755);
  }
}
