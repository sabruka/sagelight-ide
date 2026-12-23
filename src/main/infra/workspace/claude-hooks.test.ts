import { describe, expect, it } from 'vitest';
import { agentStateFor, claudeArgv, hookSettings, promptAfter } from './claude-hooks';

describe('hookSettings', () => {
  it('sends each state-changing hook event, and the session ending, to the events file, its path quoted', () => {
    const settings = JSON.parse(hookSettings("/Users/me/Library/Application Support/Sagelight/it's/t1.jsonl")) as {
      hooks: Record<string, { hooks: { type: string; command: string }[] }[]>;
    };
    expect(Object.keys(settings.hooks)).toEqual([
      'SessionStart',
      'UserPromptSubmit',
      'PreToolUse',
      'Notification',
      'Stop',
      'SessionEnd',
    ]);
    const command = settings.hooks.Stop![0]!.hooks[0]!;
    expect(command.type).toBe('command');
    expect(command.command).toBe(
      `{ cat; echo; } >> '/Users/me/Library/Application Support/Sagelight/it'\\''s/t1.jsonl'`,
    );
  });
});

describe('agentStateFor', () => {
  it.each([
    ['SessionStart', 'idle'],
    ['UserPromptSubmit', 'working'],
    ['PreToolUse', 'working'],
    ['Notification', 'waiting'],
    ['Stop', 'done'],
    ['SubagentStop', null],
    ['SessionEnd', null],
  ])('%s → %s', (event, state) => expect(agentStateFor(event)).toBe(state));
});

describe('promptAfter', () => {
  it.each([
    ['SessionStart', 'ready'],
    ['Stop', 'ready'],
    ['UserPromptSubmit', 'busy'],
    ['PreToolUse', 'busy'],
    ['SessionEnd', 'ended'],
    ['Notification', null],
    ['SubagentStop', null],
  ])('%s → %s', (event, prompt) => expect(promptAfter(event)).toBe(prompt));
});

describe('claudeArgv', () => {
  const settings = '{"hooks":{}}';

  it('starts a new session with its id and the hooks, keeping the prompt after --', () => {
    expect(claudeArgv(['/bin/claude', '--', 'Fix it'], { start: 'abc' }, settings)).toEqual([
      '/bin/claude',
      '--session-id',
      'abc',
      '--settings',
      settings,
      '--',
      'Fix it',
    ]);
  });

  it('resumes a session by id, without the old prompt', () => {
    expect(claudeArgv(['/bin/claude', '--', 'Fix it'], { resume: 'abc' }, settings)).toEqual([
      '/bin/claude',
      '--resume',
      'abc',
      '--settings',
      settings,
    ]);
  });

  it('resumes with a prompt when given one', () => {
    expect(claudeArgv(['/bin/claude'], { resume: 'abc', prompt: 'Please continue.' }, settings).slice(1)).toEqual([
      '--resume',
      'abc',
      '--settings',
      settings,
      '--',
      'Please continue.',
    ]);
  });
});
