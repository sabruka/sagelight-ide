// `npm run dev`. A dev run uses Electron's own app bundle, and the Dock labels an app by its bundle's file name, so it
// showed "Electron". On macOS this clones that bundle (copy-on-write, near free) to "<productName>.app", names it in
// Info.plist for the menu bar and Cmd-Tab, re-signs it ad hoc (the signature covers Info.plist), and has electron-vite
// launch it through ELECTRON_EXEC_PATH. The clone is remade when Electron's version changes. Packaged builds take the
// name from electron-builder.yml.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const { productName } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

function namedBundle() {
  const source = join(root, 'node_modules', 'electron', 'dist', 'Electron.app');
  const bundle = join(root, 'node_modules', '.sagelight-dev', `${productName}.app`);
  const read = (app, key) => {
    try {
      return execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, join(app, 'Contents', 'Info.plist')], {
        encoding: 'utf8',
      }).trim();
    } catch {
      return null;
    }
  };
  const fresh =
    existsSync(bundle) &&
    read(bundle, 'CFBundleVersion') === read(source, 'CFBundleVersion') &&
    read(bundle, 'CFBundleName') === productName &&
    read(bundle, 'CFBundleDisplayName') === productName;
  if (!fresh) {
    rmSync(bundle, { recursive: true, force: true });
    mkdirSync(join(bundle, '..'), { recursive: true });
    execFileSync('cp', ['-cR', source, bundle]);
    const plist = join(bundle, 'Contents', 'Info.plist');
    for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
      try {
        execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${key} ${productName}`, plist]);
      } catch {
        execFileSync('/usr/libexec/PlistBuddy', ['-c', `Add :${key} string ${productName}`, plist]);
      }
    }
    execFileSync('codesign', ['--force', '--sign', '-', bundle], { stdio: 'ignore' });
    console.log(`Made the dev app bundle "${productName}.app".`);
  }
  return join(bundle, 'Contents', 'MacOS', 'Electron');
}

const env = { ...process.env };
if (process.platform === 'darwin') env.ELECTRON_EXEC_PATH = namedBundle();
const child = spawn('electron-vite', ['dev', ...process.argv.slice(2)], {
  env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
