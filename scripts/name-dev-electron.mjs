// Runs before `npm run dev` (the predev script). A dev run uses Electron's own app bundle, so macOS shows "Electron"
// in the menu bar, the Dock and Cmd-Tab whatever app.name says. This renames that bundle to the product name and
// re-signs it ad hoc, since the signature covers Info.plist. Packaged builds take the name from electron-builder.yml.
// Does nothing off macOS, or when the bundle already has the name.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const { productName } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const bundle = join(root, 'node_modules', 'electron', 'dist', 'Electron.app');
const plist = join(bundle, 'Contents', 'Info.plist');

if (process.platform === 'darwin' && existsSync(plist)) {
  const buddy = (command) => execFileSync('/usr/libexec/PlistBuddy', ['-c', command, plist], { encoding: 'utf8' });
  const named = (key) => {
    try {
      return buddy(`Print :${key}`).trim() === productName;
    } catch {
      return false;
    }
  };
  if (!named('CFBundleName') || !named('CFBundleDisplayName')) {
    for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
      try {
        buddy(`Set :${key} ${productName}`);
      } catch {
        buddy(`Add :${key} string ${productName}`);
      }
    }
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'ignore' });
    console.log(`Named the dev Electron bundle "${productName}".`);
  }
}
