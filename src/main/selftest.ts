// SAGELIGHT_SELFTEST=1: once the window loads, check that every external loads in this build,
// write a JSON report (SAGELIGHT_SELFTEST_LOG, default `<userData>/selftest.log`) and exit 0 or 1.

import { app, type BrowserWindow } from 'electron';
import { execFile } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { check, runNativeChecks } from './native-checks';
import { bundledAgentsDir, claudeExecutablePath } from './paths';

const API_AREAS = ['inbox', 'feedback', 'itemState', 'terminals', 'agents', 'settings'];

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

export async function runSelftest(win: BrowserWindow): Promise<void> {
  await new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()));
  const checks = {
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
