import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LaunchToken } from '@shared/domain';
import {
  HerdrApp,
  ITERM_SCRIPT,
  ItermApp,
  itermCommand,
  launchScript,
  type RunApp,
  type TerminalLaunch,
} from './terminal-apps';

const DANGEROUS = `it's $(rm -rf ~) "quoted"\nsecond line`;

const launch = (overrides: Partial<TerminalLaunch> = {}): TerminalLaunch => ({
  token: 'tok-1' as LaunchToken,
  title: 'PLAT-482',
  folder: "/Users/me/git/o'brien app",
  argv: ['/usr/local/bin/claude', '--disallowedTools=Bash(git push:*)', '--', DANGEROUS],
  ...overrides,
});

/** Records each call; answers with the scripted result for its file and first argument. */
function recorder(fail: Record<string, Error> = {}) {
  const calls: Array<{ file: string; args: readonly string[] }> = [];
  const run: RunApp = async (file, args) => {
    calls.push({ file, args });
    const failure = fail[`${file} ${args[0]}`];
    if (failure) throw failure;
    return '';
  };
  return { calls, run };
}

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'sagelight-apps-')));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('HerdrApp', () => {
  it('checks Herdr is open, makes a Space in the folder that runs the argv as JSON data, then brings Herdr forward', async () => {
    const { calls, run } = recorder();
    await new HerdrApp(run, 'darwin').open(launch());

    expect(calls[0]).toEqual({ file: 'herdr-app', args: ['status'] });
    expect(calls[1]?.file).toBe('herdr-app');
    expect(calls[1]?.args.slice(0, 2)).toEqual(['do', 'space.new']);
    expect(JSON.parse(calls[1]?.args[2] ?? '')).toEqual({
      name: 'PLAT-482',
      folder: "/Users/me/git/o'brien app",
      argv: ['/usr/local/bin/claude', '--disallowedTools=Bash(git push:*)', '--', DANGEROUS],
      focus: true,
    });
    expect(calls[2]).toEqual({ file: 'open', args: ['-b', 'dev.herdr.app'] });
    expect(calls).toHaveLength(3);
  });

  it('still counts the launch when raising the window fails, and skips it off macOS', async () => {
    const failing = recorder({ 'open -b': new Error('LSOpenURLsWithRole() failed') });
    await expect(new HerdrApp(failing.run, 'darwin').open(launch())).resolves.toBeUndefined();

    const linux = recorder();
    await new HerdrApp(linux.run, 'linux').open(launch());
    expect(linux.calls.map((call) => call.file)).toEqual(['herdr-app', 'herdr-app']);
  });

  it('shortens a long title for the Space name', async () => {
    const { calls, run } = recorder();
    await new HerdrApp(run).open(launch({ title: 'Investigate: '.padEnd(80, 'x') }));

    const { name } = JSON.parse(calls[1]?.args[2] ?? '') as { name: string };
    expect(name).toHaveLength(48);
    expect(name.endsWith('…')).toBe(true);
  });

  it('says to open Herdr when it is not running, and opens nothing', async () => {
    const { calls, run } = recorder({ 'herdr-app status': new Error('no window answered') });

    await expect(new HerdrApp(run).open(launch())).rejects.toThrow("Herdr isn't open. Open Herdr, then try again.");
    expect(calls).toHaveLength(1);
  });

  it('says herdr-app is missing when it is not on PATH', async () => {
    const missing = Object.assign(new Error('spawn herdr-app ENOENT'), { code: 'ENOENT' });
    const { run } = recorder({ 'herdr-app status': missing });

    await expect(new HerdrApp(run).open(launch())).rejects.toThrow("herdr-app isn't on PATH");
  });
});

describe('ItermApp', () => {
  it('writes a launch script and asks osascript to type the cd and the script into a new tab', async () => {
    const { calls, run } = recorder();
    await new ItermApp(run, join(dir, 'launches')).open(launch());

    const script = join(dir, 'launches', 'tok-1.sh');
    expect(calls).toEqual([
      {
        file: 'osascript',
        args: ['-e', ITERM_SCRIPT, `cd '/Users/me/git/o'\\''brien app' && /bin/sh '${script}'`, 'PLAT-482'],
      },
    ]);
    expect(readFileSync(script, 'utf8')).toBe(launchScript(launch()));
    expect(statSync(script).mode & 0o777).toBe(0o700);
  });

  it('wraps a failure in a message that names iTerm', async () => {
    const { run } = recorder({ 'osascript -e': new Error('Not authorized to send Apple events to iTerm.') });

    await expect(new ItermApp(run, dir).open(launch())).rejects.toThrow(
      "Couldn't open iTerm: Not authorized to send Apple events to iTerm.",
    );
  });

  it('builds a script that hands every argv word over unchanged, quotes, $() and newlines included', () => {
    const script = join(dir, 'echo.sh');
    const printer = ['/bin/sh', '-c', 'for a in "$@"; do printf "[%s]" "$a"; done', 'sh'];
    const text = launchScript(launch({ argv: [...printer, 'one', DANGEROUS] }));
    writeFileSync(script, text);

    expect(execFileSync('/bin/sh', [script], { encoding: 'utf8' })).toBe(`[one][${DANGEROUS}]`);
  });

  it('quotes the folder and script for the shell iTerm types into', () => {
    expect(itermCommand('/a b/c', '/s.sh')).toBe(`cd '/a b/c' && /bin/sh '/s.sh'`);
  });
});
