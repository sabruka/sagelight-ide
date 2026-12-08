import { describe, expect, it } from 'vitest';
import { terminalEnv } from './terminal-env';

describe('terminalEnv', () => {
  it('keeps the owner environment, declares a colour terminal, and drops what marks a Claude Code session', () => {
    const env = terminalEnv({
      PATH: '/usr/bin',
      HOME: '/Users/me',
      CLAUDECODE: '1',
      CLAUDE_CODE_ENTRYPOINT: 'cli',
      TERM: 'dumb',
      EMPTY: undefined,
    });
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/Users/me', TERM: 'xterm-256color', COLORTERM: 'truecolor' });
  });
});
