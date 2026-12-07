import { spawn } from 'node-pty';

/** A process to run in a pseudo-terminal: an argv array, never a shell string. */
export interface Launch {
  file: string;
  args: readonly string[];
  env: Readonly<Record<string, string>>;
  cwd: string;
  cols: number;
  rows: number;
}

export interface PtyProcess {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  onData(listener: (data: string) => void): void;
  onExit(listener: (exitCode: number) => void): void;
}

/** Starts processes in pseudo-terminals. The session manager depends on this, not on node-pty. */
export interface PtyHost {
  spawn(launch: Launch): PtyProcess;
}

export class NodePtyHost implements PtyHost {
  spawn(launch: Launch): PtyProcess {
    const pty = spawn(launch.file, [...launch.args], {
      name: 'xterm-256color',
      cols: launch.cols,
      rows: launch.rows,
      cwd: launch.cwd,
      env: launch.env,
    });
    return {
      write: (data) => pty.write(data),
      resize: (cols, rows) => pty.resize(cols, rows),
      kill: () => pty.kill(),
      onData: (listener) => void pty.onData(listener),
      onExit: (listener) => void pty.onExit(({ exitCode }) => listener(exitCode)),
    };
  }
}
