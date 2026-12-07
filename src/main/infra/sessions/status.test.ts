import { describe, expect, it } from 'vitest';
import { STATUS_LINE_PREFIXES, type SessionStatus } from '@shared/domain';
import { IDLE, nextStatus } from './status';

const working: SessionStatus = { state: 'working' };
const stop = (lastAssistantText: string | null) =>
  nextStatus(working, { event: 'Stop', claudeSessionId: 's1', lastAssistantText });

describe('nextStatus', () => {
  it.each(STATUS_LINE_PREFIXES)('stops with outcome %s when the last line starts with it', (prefix) => {
    expect(stop(`Looked at the PR.\n\n${prefix}: all set  \n`)).toEqual({
      state: 'stopped',
      outcome: prefix,
      line: `${prefix}: all set`,
    });
  });

  it('stops with no outcome when the last line has no prefix', () => {
    expect(stop('done: earlier line\nAnything else?')).toEqual({
      state: 'stopped',
      outcome: null,
      line: 'Anything else?',
    });
  });

  it('stops with no outcome and no line when Claude said nothing', () => {
    expect(stop(null)).toEqual(IDLE);
    expect(stop('  \n ')).toEqual(IDLE);
  });

  it('matches the prefix case-insensitively', () => {
    expect(stop('Needs-Decision: pick a or b')).toMatchObject({ outcome: 'needs-decision' });
  });

  it('goes back to working on a prompt or a tool call', () => {
    const stopped = stop('done: ok');
    expect(nextStatus(stopped, { event: 'UserPromptSubmit', claudeSessionId: 's1' })).toEqual(working);
    expect(nextStatus(IDLE, { event: 'PreToolUse', claudeSessionId: 's1' })).toEqual(working);
  });

  it('needs the owner on a notification while working', () => {
    const input = {
      event: 'Notification',
      claudeSessionId: 's1',
      message: 'Claude needs permission to use Bash',
    } as const;
    expect(nextStatus(working, input)).toEqual({ state: 'needs-you', why: 'Claude needs permission to use Bash' });
  });

  it('ignores the idle reminder once the turn has stopped', () => {
    const stopped = stop('done: ok');
    expect(nextStatus(stopped, { event: 'Notification', claudeSessionId: 's1', message: 'waiting' })).toBe(stopped);
  });

  it('exits on pty exit and stays exited', () => {
    const exited = nextStatus(working, { event: 'exit', exitCode: 3 });
    expect(exited).toEqual({ state: 'exited', exitCode: 3 });
    expect(nextStatus(exited, { event: 'UserPromptSubmit', claudeSessionId: 's1' })).toBe(exited);
  });
});
