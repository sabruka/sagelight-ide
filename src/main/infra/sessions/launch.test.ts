import { describe, expect, it } from 'vitest';
import type { AgentDefinition, AgentFile, TerminalId, TerminalProfile } from '@shared/domain';
import { agentFrom, findOnPath, planLaunch, titleFor, type LaunchContext } from './launch';

const reviewer: AgentDefinition = {
  name: 'reviewer',
  description: 'Reviews code',
  tools: [],
  model: null,
  prompt: 'You review code.',
};

const context: LaunchContext = {
  platform: 'darwin',
  env: { SHELL: '/bin/zsh', PATH: '/usr/bin' },
  claudeBinary: '/bin/claude',
  hookSettingsFile: '/data/hooks/settings.json',
  eventsDir: '/data/sessions',
  agent: (name) => {
    if (name === 'reviewer') return reviewer;
    if (name === 'tooled') return { ...reviewer, name: 'tooled', tools: ['Read', 'Grep'], model: 'sonnet' };
    throw new Error(`agent ${name} is missing or invalid`);
  },
};

const plan = (profile: TerminalProfile, overrides: Partial<LaunchContext> = {}, claudeArgs: string[] = []) =>
  planLaunch(
    { id: 't1' as TerminalId, profile, cwd: '/work', cols: 80, rows: 24, claudeArgs },
    { ...context, ...overrides },
  );

describe('planLaunch', () => {
  it('runs $SHELL as a login shell on macOS, plain on Linux, and PowerShell on Windows', () => {
    expect(plan({ kind: 'shell' })).toEqual({
      file: '/bin/zsh',
      args: ['-l'],
      env: context.env,
      cwd: '/work',
      cols: 80,
      rows: 24,
    });
    expect(plan({ kind: 'shell' }, { platform: 'linux' })).toMatchObject({ file: '/bin/zsh', args: [] });
    expect(plan({ kind: 'shell' }, { platform: 'win32' })).toMatchObject({ file: 'powershell.exe', args: [] });
  });

  it('runs a custom command as given', () => {
    expect(plan({ kind: 'custom', label: 'logs', command: '/usr/bin/tail', args: ['-f', 'a b.log'] })).toMatchObject({
      file: '/usr/bin/tail',
      args: ['-f', 'a b.log'],
      env: context.env,
    });
  });

  it('starts claude with the hook settings, the hook env, and the prompt after --', () => {
    expect(plan({ kind: 'claude', prompt: '--not-a-flag' }, {}, ['--disallowedTools=Edit'])).toMatchObject({
      file: '/bin/claude',
      args: ['--settings', '/data/hooks/settings.json', '--disallowedTools=Edit', '--', '--not-a-flag'],
      env: { ...context.env, SAGELIGHT_TERMINAL_ID: 't1', SAGELIGHT_EVENTS_DIR: '/data/sessions' },
    });
  });

  it('resumes a Claude session', () => {
    expect(plan({ kind: 'claude', resumeSessionId: 'abc' }).args).toEqual([
      '--settings',
      '/data/hooks/settings.json',
      '--resume',
      'abc',
    ]);
  });

  it('passes an agent as inline JSON, leaving out empty tools and a null model', () => {
    expect(plan({ kind: 'claude', agent: 'reviewer' }).args.slice(2)).toEqual([
      '--agents',
      JSON.stringify({ reviewer: { description: 'Reviews code', prompt: 'You review code.' } }),
      '--agent',
      'reviewer',
    ]);
    expect(JSON.parse(plan({ kind: 'claude', agent: 'tooled' }).args[3]!)).toEqual({
      tooled: { description: 'Reviews code', prompt: 'You review code.', tools: ['Read', 'Grep'], model: 'sonnet' },
    });
  });

  it('rejects a missing or invalid agent', () => {
    expect(() => plan({ kind: 'claude', agent: 'ghost' })).toThrow('agent ghost is missing or invalid');
  });
});

describe('titleFor', () => {
  it('names tabs after the shell, the custom label, or the agent', () => {
    expect(titleFor({ kind: 'shell' }, context)).toBe('zsh');
    expect(titleFor({ kind: 'shell' }, { ...context, platform: 'win32' })).toBe('powershell');
    expect(titleFor({ kind: 'custom', label: 'logs', command: 'tail', args: [] }, context)).toBe('logs');
    expect(titleFor({ kind: 'claude', agent: 'reviewer' }, context)).toBe('claude: reviewer');
    expect(titleFor({ kind: 'claude' }, context)).toBe('claude');
  });
});

describe('findOnPath', () => {
  it('returns the first executable match', () => {
    const exists = (file: string) => ['/b/claude', '/c/claude'].includes(file);
    expect(findOnPath('claude', '/a::/b:/c', 'darwin', exists)).toBe('/b/claude');
    expect(findOnPath('claude', '/a', 'darwin', exists)).toBeNull();
    expect(findOnPath('claude', undefined, 'darwin', exists)).toBeNull();
  });
});

describe('agentFrom', () => {
  const catalog = {
    list: (): AgentFile[] => [
      { valid: true, fileName: 'reviewer.md', path: '/a/reviewer.md', content: '', definition: reviewer },
      { valid: false, fileName: 'broken.md', path: '/a/broken.md', content: '', error: 'bad front matter' },
    ],
  };

  it('finds a valid agent by name and rejects missing or invalid ones', () => {
    const agent = agentFrom(catalog);
    expect(agent('reviewer')).toBe(reviewer);
    expect(() => agent('broken')).toThrow('agent "broken" is missing or invalid');
    expect(() => agent('ghost')).toThrow('agent "ghost" is missing or invalid');
  });

  it('feeds an agent profile from the catalog into the launch', () => {
    expect(plan({ kind: 'claude', agent: 'reviewer' }, { agent: agentFrom(catalog) }).args.at(-1)).toBe('reviewer');
  });
});
