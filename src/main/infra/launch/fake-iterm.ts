// Stands in for iTerm in end-to-end runs (SAGELIGHT_FAKE_ITERM): answers the osascript and `ps` calls ItermApp makes as
// iTerm and macOS would, and records each as a JSON line in the file the variable names. A new tab runs its command in
// a background shell, so the fake `claude` a spec puts on PATH runs with Sagelight's hooks; what Sagelight types into
// the tab reaches that shell's stdin. Nothing is shown, and no real iTerm or osascript is asked anything.

import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import {
  ITERM_CLOSE_SCRIPT,
  ITERM_FOCUS_SCRIPT,
  ITERM_SCRIPT,
  ITERM_SEND_SCRIPT,
  ITERM_SESSIONS_SCRIPT,
  type TerminalAppRunners,
} from './terminal-apps';

export class FakeIterm {
  /** Each tab's shell by its session id, `fake-iterm-<n>`, which also stands for its tty. */
  private readonly tabs = new Map<string, ChildProcess>();

  constructor(private readonly log: string) {}

  /** ItermApp's runners: commands and queries alike. */
  readonly runners: TerminalAppRunners = {
    run: (file, args) => this.answer(file, args),
    query: (file, args) => this.answer(file, args),
  };

  /** Ends every tab's shell. */
  dispose(): void {
    for (const tab of this.tabs.values()) tab.kill();
  }

  private async answer(file: string, args: readonly string[]): Promise<string> {
    appendFileSync(this.log, `${JSON.stringify({ file, args })}\n`);
    // A tab is open while its shell runs, which is while Claude does: the shell ends with it.
    const open = [...this.tabs].filter(([, tab]) => tab.exitCode === null && tab.signalCode === null);
    if (file === 'ps') return open.map(([id]) => `${id} claude\n`).join('');
    if (file !== 'osascript') throw new Error(`The fake iTerm doesn't run ${file}.`);
    const [, script, ...argv] = args;
    const tab = open.find(([id]) => id === argv[0])?.[1];
    switch (script) {
      case ITERM_SCRIPT: {
        const id = `fake-iterm-${this.tabs.size + 1}`;
        this.tabs.set(id, spawn('/bin/sh', ['-c', argv[0] ?? ''], { stdio: ['pipe', 'ignore', 'ignore'] }));
        return `${id}\n`;
      }
      case ITERM_SESSIONS_SCRIPT:
        return open.map(([id]) => `${id}\t/dev/${id}\n`).join('');
      case ITERM_FOCUS_SCRIPT:
        return tab ? 'ok\n' : '';
      case ITERM_SEND_SCRIPT: {
        if (!tab) return '';
        tab.stdin?.write(argv[1] ?? '');
        await new Promise((resolve) => setTimeout(resolve, Number(argv[2])));
        tab.stdin?.write('\r');
        return 'ok\n';
      }
      case ITERM_CLOSE_SCRIPT:
        tab?.kill();
        return tab ? 'ok\n' : '';
      default:
        throw new Error("The fake iTerm doesn't know that script.");
    }
  }
}
