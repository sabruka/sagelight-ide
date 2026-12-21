// npm postinstall, and run by the Makefile after npm ci (an npm set to ignore-scripts skips postinstall). node-pty's prebuilt `spawn-helper` ships without its execute bit, and without it every Workspace
// terminal fails with "posix_spawnp failed".
import { chmodSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const prebuilds = join(import.meta.dirname, '..', 'node_modules', 'node-pty', 'prebuilds');
if (existsSync(prebuilds)) {
  for (const platform of readdirSync(prebuilds)) {
    const helper = join(prebuilds, platform, 'spawn-helper');
    if (existsSync(helper)) chmodSync(helper, 0o755);
  }
}
