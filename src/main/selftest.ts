// SAGELIGHT_SELFTEST=1: once the window loads, check that every external loads in this build,
// write a JSON report (SAGELIGHT_SELFTEST_LOG, default `<userData>/selftest.log`) and exit 0 or 1.

import { app, type BrowserWindow } from 'electron';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { check, runNativeChecks } from './native-checks';
import { bundledAgentsDir, claudeExecutablePath } from './paths';

const API_AREAS = ['intake', 'assistant', 'feedback', 'itemState', 'pullRequests', 'launches', 'settings'];

// A new profile opens on first-run setup instead of the top bar; either proves the renderer rendered.
const NAV_LABELS = `new Promise((resolve, reject) => {
  const deadline = Date.now() + 10000;
  const poll = () => {
    const labels = [...document.querySelectorAll('nav[aria-label="Primary"] button')].map((b) => b.textContent);
    if (labels.length === 0 && document.querySelector('[aria-label="Set up Sagelight"]')) resolve(['Set up Sagelight']);
    else if (labels.length > 0) resolve(labels);
    else if (Date.now() > deadline) reject(new Error('neither the top bar nor setup rendered'));
    else setTimeout(poll, 50);
  };
  poll();
})`;

export const selftestRequested = (): boolean => process.env.SAGELIGHT_SELFTEST === '1';

async function claudeVersion(): Promise<string> {
  const { stdout } = await promisify(execFile)(claudeExecutablePath(), ['--version'], { timeout: 30_000 });
  return stdout.trim();
}

async function preloadApi(win: BrowserWindow): Promise<string> {
  const keys = (await win.webContents.executeJavaScript('Object.keys(window.sagelight ?? {})')) as string[];
  const missing = API_AREAS.filter((area) => !keys.includes(area));
  if (missing.length > 0) throw new Error(`window.sagelight is missing ${missing.join(', ')}`);
  return `window.sagelight exposes ${keys.join(', ')}`;
}

async function windowShown(win: BrowserWindow): Promise<string> {
  const labels = (await win.webContents.executeJavaScript(NAV_LABELS)) as string[];
  if (process.env.SAGELIGHT_BACKGROUND !== '1' && !win.isVisible()) throw new Error('window is not visible');
  return `window rendered: ${labels.join(', ')}`;
}

export async function runSelftest(win: BrowserWindow): Promise<void> {
  await Promise.all([once(win.webContents, 'did-finish-load'), once(win, 'ready-to-show')]);
  const checks = {
    window: await check(() => windowShown(win)),
    ...(await runNativeChecks()),
    claudeCli: await check(claudeVersion),
    bundledAgents: await check(() => readdirSync(bundledAgentsDir()).join(', ')),
    preloadApi: await check(() => preloadApi(win)),
  };
  const ok = Object.values(checks).every((result) => result.ok);
  const report = {
    ok,
    packaged: app.isPackaged,
    electron: process.versions.electron,
    platform: `${process.platform}-${process.arch}`,
    checks,
  };
  const logPath = process.env.SAGELIGHT_SELFTEST_LOG ?? join(app.getPath('userData'), 'selftest.log');
  writeFileSync(logPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`[selftest] ${ok ? 'PASS' : 'FAIL'} ${logPath}`);
  app.exit(ok ? 0 : 1);
}
