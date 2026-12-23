import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ItemId, LaunchToken } from '@shared/domain';
import { hookSettings, SUBMIT_DELAY_MS } from '../workspace/claude-hooks';
import {
  claudeTerminals,
  HerdrApp,
  ITERM_CLOSE_SCRIPT,
  ITERM_FOCUS_SCRIPT,
  ITERM_SCRIPT,
  ITERM_SEND_SCRIPT,
  ITERM_SESSIONS_SCRIPT,
  ItermApp,
  itermCommand,
  launchScript,
  type RunApp,
  type SessionProbe,
  type TerminalAppRunners,
  type TerminalLaunch,
} from './terminal-apps';

const DANGEROUS = `it's $(rm -rf ~) "quoted"\nsecond line`;

const launch = (overrides: Partial<TerminalLaunch> = {}): TerminalLaunch => ({
  token: 'tok-1' as LaunchToken,
  itemId: 'jira:PLAT-482' as ItemId,
  title: 'PLAT-482',
  folder: "/Users/me/git/o'brien app",
  argv: ['/usr/local/bin/claude', '--disallowedTools=Bash(git push:*)', '--', DANGEROUS],
  ...overrides,
});

/**
 * Records each command, `run` and `query` alike; answers with the scripted result for its file and first two
 * arguments, or its file and first argument, else ''.
 */
function recorder(fail: Record<string, Error> = {}, answers: Record<string, string> = {}) {
  const calls: Array<{ file: string; args: readonly string[]; query?: true }> = [];
  const answer = (file: string, args: readonly string[]) => {
    for (const key of [`${file} ${args[0]} ${args[1]}`, `${file} ${args[0]}`]) {
      const failure = fail[key];
      if (failure) throw failure;
      if (key in answers) return answers[key]!;
    }
    return '';
  };
  const run: RunApp = async (file, args) => {
    calls.push({ file, args });
    return answer(file, args);
  };
  const query: RunApp = async (file, args) => {
    calls.push({ file, args, query: true });
    return answer(file, args);
  };
  const runners: TerminalAppRunners = { run, query };
  return { calls, run: runners };
}

const probe = (key: string, title: string, handles: string[] = []): SessionProbe => ({ key, title, handles });

/** `herdr-app ls` with one Space per [name, app of its terminal]. */
const herdrListing = (...spaces: Array<[string, string | null]>) =>
  JSON.stringify({
    spaces: spaces.map(([name, app], index) => ({
      id: `sp${index}`,
      name,
      folder: '/x',
      active: false,
      tabs: [{ id: `tb${index}`, name: '1', terminals: [{ terminal: `t${index}`, pane: 'p', status: 'idle', app }] }],
    })),
  });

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
    await expect(new HerdrApp(failing.run, 'darwin').open(launch())).resolves.toBeNull();

    const linux = recorder();
    await new HerdrApp(linux.run, 'linux').open(launch());
    expect(linux.calls.map((call) => call.file)).toEqual(['herdr-app', 'herdr-app']);
  });

  it('shortens a long title for the Space name', async () => {
    const { calls, run } = recorder();
    await new HerdrApp(run).open(launch({ title: 'Slack: '.padEnd(80, 'x') }));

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

  it('finds a session by the Space name, only while Claude Code runs in it', async () => {
    const listing = herdrListing(['PLAT-482', 'claude-code'], ['QA PLAT-482', null], ['web', 'claude-code']);
    const { calls, run } = recorder({}, { 'herdr-app ls': listing });

    const found = await new HerdrApp(run).findSessions([
      probe('a', 'PLAT-482'),
      probe('b', 'QA PLAT-482'),
      probe('c', 'PLAT-999'),
    ]);

    expect([...found]).toEqual([['a', JSON.stringify({ space: 'sp0', terminal: 't0' })]]);
    expect(calls).toEqual([{ file: 'herdr-app', args: ['ls'], query: true }]);
  });

  it('matches a long title by its shortened Space name', async () => {
    const title = 'Can someone look at the flaky checkout test on the orders page?';
    const short = 'Can someone look at the flaky checkout test on…';
    const { run } = recorder({}, { 'herdr-app ls': herdrListing([short, 'claude-code']) });

    expect((await new HerdrApp(run).findSessions([probe('a', title)])).has('a')).toBe(true);
  });

  it('finds nothing when Herdr is closed or answers something else, and asks nothing for no probes', async () => {
    const closed = recorder({ 'herdr-app ls': new Error('no window answered') });
    expect((await new HerdrApp(closed.run).findSessions([probe('a', 'PLAT-482')])).size).toBe(0);

    const odd = recorder({}, { 'herdr-app ls': 'not json' });
    expect((await new HerdrApp(odd.run).findSessions([probe('a', 'PLAT-482')])).size).toBe(0);

    const none = recorder();
    expect((await new HerdrApp(none.run).findSessions([])).size).toBe(0);
    expect(none.calls).toEqual([]);
  });

  it('lists every Space as a window, Claude in it or not, and none when Herdr is closed', async () => {
    const { run } = recorder({}, { 'herdr-app ls': herdrListing(['PLAT-482', 'claude-code'], ['QA PLAT-482', null]) });
    expect(await new HerdrApp(run).listWindows()).toEqual([
      { handle: '{"space":"sp0"}', title: 'PLAT-482' },
      { handle: '{"space":"sp1"}', title: 'QA PLAT-482' },
    ]);

    const closed = recorder({ 'herdr-app ls': new Error('no window answered') });
    expect(await new HerdrApp(closed.run).listWindows()).toEqual([]);
  });

  it('closes a Space without asking, from a window or a session handle, and never brings Herdr forward', async () => {
    const { calls, run } = recorder();
    await new HerdrApp(run, 'darwin').close('{"space":"sp0"}');
    await new HerdrApp(run, 'darwin').close(JSON.stringify({ space: 'sp7', terminal: 't1h' }));

    expect(calls).toEqual([
      { file: 'herdr-app', args: ['do', 'space.close', '{"id":"sp0","confirmed":true}'] },
      { file: 'herdr-app', args: ['do', 'space.close', '{"id":"sp7","confirmed":true}'] },
    ]);
    const failing = recorder({ 'herdr-app do space.close': new Error('no such space') });
    await expect(new HerdrApp(failing.run).close('{"space":"sp0"}')).rejects.toThrow(
      "Couldn't close the Herdr Space: no such space",
    );
  });

  it('focuses a session: shows its Space and agent, then brings Herdr forward', async () => {
    const { calls, run } = recorder({ 'herdr-app do agent.focus': new Error('no such agent') });
    await new HerdrApp(run, 'darwin').focus(JSON.stringify({ space: 'sp7', terminal: 't1h' }));

    expect(calls).toEqual([
      { file: 'herdr-app', args: ['do', 'space.select', '{"id":"sp7"}'] },
      { file: 'herdr-app', args: ['do', 'agent.focus', '{"terminal":"t1h"}'] },
      { file: 'open', args: ['-b', 'dev.herdr.app'] },
    ]);
  });
});

describe('ItermApp', () => {
  it('writes a launch script, asks osascript to type the cd and the script into a new tab, and returns its id', async () => {
    const { calls, run } = recorder({}, { 'osascript -e': 'w0t1p0:ABC\n' });
    await expect(new ItermApp(run, join(dir, 'launches')).open(launch())).resolves.toBe('w0t1p0:ABC');

    const script = join(dir, 'launches', 'tok-1.sh');
    expect(calls).toEqual([
      {
        file: 'osascript',
        args: ['-e', ITERM_SCRIPT, `cd '/Users/me/git/o'\\''brien app' && /bin/sh '${script}'`, 'PLAT-482'],
      },
    ]);
    expect(statSync(script).mode & 0o777).toBe(0o700);
  });

  it('runs Claude with Sagelight’s hooks, into the launch’s events file, linked by the session’s id', async () => {
    const { run } = recorder({}, { 'osascript -e': 'w0t1p0:ABC\n' });
    await new ItermApp(run, join(dir, 'launches')).open(launch());

    const [binary, ...rest] = launch().argv;
    const events = join(dir, 'launches', 'tok-1.jsonl');
    expect(readFileSync(join(dir, 'launches', 'tok-1.sh'), 'utf8')).toBe(
      launchScript(launch({ argv: [binary!, '--settings', hookSettings(events), ...rest] })),
    );
    expect(readlinkSync(join(dir, 'launches', 'w0t1p0:ABC.jsonl'))).toBe('tok-1.jsonl');
  });

  it('links nothing when it gets no session id back, as in background mode', async () => {
    await expect(new ItermApp(recorder().run, join(dir, 'launches')).open(launch())).resolves.toBeNull();
    expect(readdirSync(join(dir, 'launches'))).toEqual(['tok-1.sh']);
  });

  describe('send', () => {
    const SESSION = 'w0t1p0:ABC';
    const launches = () => join(dir, 'launches');
    /** What Claude's hooks append to the launch's events file. */
    const hook = (event: string) =>
      appendFileSync(join(launches(), 'tok-1.jsonl'), `${JSON.stringify({ hook_event_name: event })}\n`);
    /** An iTerm whose tab for tok-1 is SESSION, answering the send script with `typed`. */
    async function opened(typed = 'ok\n') {
      const recorded = recorder({}, { 'osascript -e': `${SESSION}\n`, [`osascript -e ${ITERM_SEND_SCRIPT}`]: typed });
      const app = new ItermApp(recorded.run, launches());
      await app.open(launch());
      recorded.calls.length = 0;
      return { app, calls: recorded.calls };
    }
    const sendCall = (text: string) => ({
      file: 'osascript',
      args: ['-e', ITERM_SEND_SCRIPT, SESSION, text, String(SUBMIT_DELAY_MS)],
    });

    it('types the message once Claude has started, then Enter on its own, bringing the tab forward', async () => {
      const { app, calls } = await opened();
      hook('SessionStart');

      expect(await app.send(SESSION, 'Look at the comments')).toBe('sent');
      expect(calls).toEqual([sendCall('Look at the comments')]);
      expect(ITERM_SEND_SCRIPT).toMatch(
        /activate\n\s*tell aSession to write text theText newline false\n\s*delay submitDelay\n\s*tell aSession to write text \(character id 13\) newline false\n/,
      );
    });

    it('sends nothing mid-turn, a permission prompt included, and types once Claude stops', async () => {
      const { app, calls } = await opened();
      hook('SessionStart');
      hook('UserPromptSubmit');
      expect(await app.send(SESSION, 'one')).toBe('busy');
      hook('PreToolUse');
      // A permission prompt mid-turn.
      hook('Notification');
      expect(await app.send(SESSION, 'two')).toBe('busy');
      expect(calls).toEqual([]);

      hook('Stop');
      // Its prompt sat idle a while.
      hook('Notification');
      expect(await app.send(SESSION, 'three')).toBe('sent');
      expect(calls).toEqual([sendCall('three')]);
    });

    it('types one message per turn: a second waits until Claude has taken the first', async () => {
      const { app, calls } = await opened();
      hook('Stop');
      expect(await app.send(SESSION, 'one')).toBe('sent');
      expect(await app.send(SESSION, 'two')).toBe('busy');
      hook('UserPromptSubmit');
      hook('Stop');
      expect(await app.send(SESSION, 'two')).toBe('sent');
      expect(calls.map((call) => call.args[3])).toEqual(['one', 'two']);
    });

    it('can’t tell before Claude starts, or once its session ends, until another starts there', async () => {
      const { app, calls } = await opened();
      expect(await app.send(SESSION, 'one')).toBe('unknown');
      hook('SessionStart');
      hook('SessionEnd');
      expect(await app.send(SESSION, 'two')).toBe('unknown');
      expect(calls).toEqual([]);
      // `/clear` ends one session and starts the next in the same Claude.
      hook('SessionStart');
      expect(await app.send(SESSION, 'three')).toBe('sent');
    });

    it('can’t tell for a session opened before the hooks, and asks iTerm nothing', async () => {
      const { calls, run } = recorder({}, { 'osascript -e': 'ok\n' });
      expect(await new ItermApp(run, launches()).send('id-from-before', 'one')).toBe('unknown');
      expect(await new ItermApp(run, launches()).send('../../etc/passwd', 'one')).toBe('unknown');
      expect(calls).toEqual([]);
    });

    it('reads where Claude is after Sagelight restarts', async () => {
      await opened();
      hook('UserPromptSubmit');
      hook('Stop');
      const { calls, run } = recorder({}, { [`osascript -e ${ITERM_SEND_SCRIPT}`]: 'ok\n' });

      expect(await new ItermApp(run, launches()).send(SESSION, 'one')).toBe('sent');
      expect(calls).toEqual([sendCall('one')]);
    });

    it('hands a message over as one osascript argument, one line, with nothing spliced into the script', async () => {
      const { app, calls } = await opened();
      hook('Stop');
      const nasty = `say "hi" \\ end tell & (do shell script "rm -rf ~") $(rm -rf ~) \`id\`\nline two\r\u001b[A\tlast`;

      expect(await app.send(SESSION, nasty)).toBe('sent');
      expect(calls).toEqual([
        sendCall(`say "hi" \\ end tell & (do shell script "rm -rf ~") $(rm -rf ~) \`id\` line two [A last`),
      ]);
    });

    it('says so when the tab has closed, or iTerm refuses', async () => {
      const closed = await opened('');
      hook('Stop');
      await expect(closed.app.send(SESSION, 'one')).rejects.toThrow('That iTerm tab has closed.');

      const failing = recorder(
        { [`osascript -e ${ITERM_SEND_SCRIPT}`]: new Error('Not authorized to send Apple events to iTerm.') },
        { 'osascript -e': 'ok\n' },
      );
      await expect(new ItermApp(failing.run, launches()).send(SESSION, 'two')).rejects.toThrow(
        "Couldn't type into iTerm: Not authorized to send Apple events to iTerm.",
      );
    });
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

  const sessions = 'id-1\t/dev/ttys004\nid-2\t/dev/ttys005\nid-3\t/dev/ttys006\n';
  const ps = [
    'ttys004  claude',
    '??       /usr/libexec/logd',
    'ttys005  -zsh',
    'ttys006  /Users/me/.local/bin/claude',
    '',
  ].join('\n');

  it('finds a recorded session while its tty still runs claude', async () => {
    const { calls, run } = recorder({}, { 'osascript -e': sessions, 'ps -A': ps });

    const found = await new ItermApp(run, dir).findSessions([
      probe('a', 'PLAT-482', ['id-1']),
      probe('b', 'QA PLAT-482', ['id-2']),
      probe('c', 'PLAT-9', ['gone', 'id-3']),
      probe('d', 'PLAT-10'),
    ]);

    expect([...found]).toEqual([
      ['a', 'id-1'],
      ['c', 'id-3'],
    ]);
    expect(calls).toEqual([
      { file: 'osascript', args: ['-e', ITERM_SESSIONS_SCRIPT], query: true },
      { file: 'ps', args: ['-A', '-o', 'tty=,comm='], query: true },
    ]);
  });

  it('asks iTerm nothing when Sagelight opened no session there, and finds nothing when it is closed', async () => {
    const none = recorder();
    expect((await new ItermApp(none.run, dir).findSessions([probe('a', 'PLAT-482')])).size).toBe(0);
    expect(none.calls).toEqual([]);

    const closed = recorder();
    expect((await new ItermApp(closed.run, dir).findSessions([probe('a', 'PLAT-482', ['id-1'])])).size).toBe(0);
    expect(closed.calls.map((call) => call.file)).toEqual(['osascript']);
  });

  it('lists every session as a window, with no name, and none when iTerm is closed', async () => {
    const { run } = recorder({}, { 'osascript -e': sessions });
    expect(await new ItermApp(run, dir).listWindows()).toEqual([
      { handle: 'id-1', title: null },
      { handle: 'id-2', title: null },
      { handle: 'id-3', title: null },
    ]);
    expect(await new ItermApp(recorder().run, dir).listWindows()).toEqual([]);
  });

  it('closes a session by its id, without activating iTerm, and says so when it has already closed', async () => {
    const closed = recorder({}, { 'osascript -e': 'ok\n' });
    await new ItermApp(closed.run, dir).close('id-1');
    expect(closed.calls).toEqual([{ file: 'osascript', args: ['-e', ITERM_CLOSE_SCRIPT, 'id-1'] }]);
    expect(ITERM_CLOSE_SCRIPT).not.toContain('activate');

    await expect(new ItermApp(recorder().run, dir).close('id-1')).rejects.toThrow('That iTerm tab has already closed.');
  });

  it('focuses a session by its id, and says so when the tab has closed', async () => {
    const shown = recorder({}, { 'osascript -e': 'ok\n' });
    await new ItermApp(shown.run, dir).focus('id-1');
    expect(shown.calls).toEqual([{ file: 'osascript', args: ['-e', ITERM_FOCUS_SCRIPT, 'id-1'] }]);

    const gone = recorder();
    await expect(new ItermApp(gone.run, dir).focus('id-1')).rejects.toThrow('That iTerm tab has closed.');
  });
});

describe('claudeTerminals', () => {
  it('reads the ttys whose command is claude', () => {
    expect(
      claudeTerminals('ttys001  claude\nttys002  /bin/zsh\n??  claude\nttys003  /opt/claude/bin/claude\n'),
    ).toEqual(new Set(['ttys001', 'ttys003']));
  });
});
