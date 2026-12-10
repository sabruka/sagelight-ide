// `npm run dev`. A dev run uses Electron's own app bundle, and the Dock labels an app by its bundle's file name, so it
// showed "Electron". On macOS this clones that bundle (copy-on-write, near free) to "<productName>.app", names it in
// Info.plist for the menu bar and Cmd-Tab, re-signs it ad hoc (the signature covers Info.plist), and has electron-vite
// launch it through ELECTRON_EXEC_PATH. The clone is remade when Electron's version changes. Packaged builds take the
// name from electron-builder.yml.
//
// After the app quits, its Dock tile still launches the clone, with no app path: Electron's default app would show its
// welcome page. The clone's default app is patched so a bare launch runs `make run` in the last folder `npm run dev`
// ran from (`launch-root`, beside the clone), then quits; a launch with an app path works as before.
import { createPackage, extractAll } from '@electron/asar';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const { productName } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

/** Bumped when the Dock launcher below changes, so existing clones are patched again. */
const DOCK_LAUNCHER = '1';
/** Where Electron's default app shows its welcome page: the bare launch. */
const WELCOME = "await loadApplicationByFile('index.html');";
/** Runs `make run` in launch-root and quits; the welcome page only when that folder is unknown. */
const LAUNCHER = `try {
        const here = path.resolve(path.dirname(process.execPath), '..', '..', '..');
        const root = fs.readFileSync(path.join(here, 'launch-root'), 'utf8').trim();
        const { spawn } = await import('node:child_process');
        const log = fs.openSync(path.join(here, 'dock-launch.log'), 'a');
        spawn('/usr/bin/make', ['run'], {
            cwd: root,
            detached: true,
            stdio: ['ignore', log, log],
            env: { ...process.env, PATH: \`/usr/bin:/bin:/usr/sbin:/sbin:\${process.env.PATH ?? ''}\` },
        }).unref();
        app.quit();
    }
    catch {
        ${WELCOME}
    }`;

/** Swaps the default app's welcome page for the launcher. False when this Electron's default app no longer matches. */
async function patchDefaultApp(bundle) {
  const archive = join(bundle, 'Contents', 'Resources', 'default_app.asar');
  const work = mkdtempSync(join(tmpdir(), 'sagelight-default-app-'));
  try {
    extractAll(archive, work);
    const main = join(work, 'main.js');
    const source = readFileSync(main, 'utf8');
    if (source.split(WELCOME).length !== 2) return false;
    writeFileSync(main, source.replace(WELCOME, LAUNCHER));
    await createPackage(work, archive);
    return true;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function namedBundle() {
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
    read(bundle, 'CFBundleDisplayName') === productName &&
    read(bundle, 'SagelightDockLauncher') === DOCK_LAUNCHER;
  if (!fresh) {
    rmSync(bundle, { recursive: true, force: true });
    mkdirSync(join(bundle, '..'), { recursive: true });
    execFileSync('cp', ['-cR', source, bundle]);
    const plist = join(bundle, 'Contents', 'Info.plist');
    const set = (key, value) => {
      try {
        execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${key} ${value}`, plist]);
      } catch {
        execFileSync('/usr/libexec/PlistBuddy', ['-c', `Add :${key} string ${value}`, plist]);
      }
    };
    for (const key of ['CFBundleName', 'CFBundleDisplayName']) set(key, productName);
    if (await patchDefaultApp(bundle)) set('SagelightDockLauncher', DOCK_LAUNCHER);
    else console.warn('This Electron changed its default app; the Dock tile shows its welcome page after a quit.');
    execFileSync('codesign', ['--force', '--sign', '-', bundle], { stdio: 'ignore' });
    console.log(`Made the dev app bundle "${productName}.app".`);
  }
  writeFileSync(join(bundle, '..', 'launch-root'), root);
  return join(bundle, 'Contents', 'MacOS', 'Electron');
}

const env = { ...process.env };
if (process.platform === 'darwin') env.ELECTRON_EXEC_PATH = await namedBundle();
const child = spawn('electron-vite', ['dev', ...process.argv.slice(2)], {
  env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
