import { describe, expect, it, vi } from 'vitest';
import type { IsoDate, ItemId, PastSession, TerminalEvent, TerminalId } from '@shared/domain';
import type { ItemLaunch } from '../handoff/item-launcher';
import type { Launch, PtyHost, PtyProcess } from '../pty/node-pty-host';
import type { LaunchContext } from './launch';
import { SessionManager, type SessionManagerDeps } from './session-manager';

class FakePty implements PtyProcess {
  written: string[] = [];
  size: [number, number] | null = null;
  killed = false;
  private dataListener: (data: string) => void = () => {};
  private exitListener: (exitCode: number) => void = () => {};
  write(data: string) {
    this.written.push(data);
  }
  resize(cols: number, rows: number) {
    this.size = [cols, rows];
  }
  kill() {
    this.killed = true;
    this.exit(129);
  }
  onData(listener: (data: string) => void) {
    this.dataListener = listener;
  }
  onExit(listener: (exitCode: number) => void) {
    this.exitListener = listener;
  }
  print(data: string) {
    this.dataListener(data);
  }
  exit(code: number) {
    this.exitListener(code);
  }
}

const launchContext: LaunchContext = {
  platform: 'darwin',
  env: { SHELL: '/bin/zsh' },
  claudeBinary: '/bin/claude',
  hookSettingsFile: '/data/hooks.json',
  eventsDir: '/data/sessions',
  agent: () => {
    throw new Error('no agents');
  },
};

function setup(overrides: Partial<SessionManagerDeps> = {}) {
  const launches: Launch[] = [];
  const ptys: FakePty[] = [];
  const pty: PtyHost = {
    spawn: (launch) => {
      launches.push(launch);
      const fake = new FakePty();
      ptys.push(fake);
      return fake;
    },
  };
  const past: PastSession[] = [];
  let next = 0;
  const deps: SessionManagerDeps = {
    pty,
    launch: launchContext,
    items: { prepare: vi.fn(async () => null) },
    past: {
      list: () => past,
      get: (id) => past.find((session) => session.claudeSessionId === id) ?? null,
      record: (session) => {
        past.splice(0, past.length, session, ...past.filter((p) => p.claudeSessionId !== session.claudeSessionId));
      },
    },
    worktrees: { removeIfClean: vi.fn(async () => true) },
    forgetEvents: vi.fn(),
    exists: (path) => !path.startsWith('/gone'),
    newId: () => `t${++next}` as TerminalId,
    now: () => new Date('2026-12-07T12:00:00.000Z'),
    ...overrides,
  };
  const manager = new SessionManager(deps);
  const events: TerminalEvent[] = [];
  manager.onEvent((event) => events.push(event));
  return { manager, deps, launches, ptys, past, events };
}

const statuses = (events: TerminalEvent[]) => events.flatMap((e) => (e.type === 'status' ? [e.status] : []));

describe('SessionManager', () => {
  it('spawns a shell, streams its output, and forwards input and resizes', () => {
    const { manager, ptys, launches, events } = setup();

    const session = manager.spawn({ profile: { kind: 'shell' }, cwd: '/home', cols: 80, rows: 24 });
    ptys[0]!.print('$ ');
    manager.write(session.id, 'echo hi\r');
    manager.resize(session.id, 100, 30);

    expect(session).toMatchObject({ id: 't1', title: 'zsh', status: { state: 'working' }, claudeSessionId: null });
    expect(launches[0]).toMatchObject({ file: '/bin/zsh', args: ['-l'], cwd: '/home' });
    expect(events).toEqual([
      { type: 'created', session },
      { type: 'data', id: 't1', data: '$ ' },
    ]);
    expect(ptys[0]!.written).toEqual(['echo hi\r']);
    expect(ptys[0]!.size).toEqual([100, 30]);
    expect(manager.list()).toEqual([session]);
  });

  it('drives a Claude session from its hook events and records it when it ends', () => {
    const { manager, ptys, past, events } = setup();
    const session = manager.spawn({ profile: { kind: 'claude', prompt: 'Say hi' }, cwd: '/w', cols: 80, rows: 24 });

    manager.applyHookEvent(session.id, { event: 'UserPromptSubmit', claudeSessionId: 'c1' });
    manager.applyHookEvent(session.id, { event: 'PreToolUse', claudeSessionId: 'c1' });
    manager.applyHookEvent(session.id, { event: 'Stop', claudeSessionId: 'c1', lastAssistantText: 'Hi.\ndone: hello' });
    ptys[0]!.exit(0);

    expect(statuses(events)).toEqual([
      { state: 'working' }, // the Claude session id arrived
      { state: 'stopped', outcome: 'done', line: 'done: hello' },
      { state: 'exited', exitCode: 0 },
    ]);
    expect(events.at(-1)).toEqual({ type: 'exit', id: session.id, exitCode: 0 });
    expect(manager.list()[0]).toMatchObject({ claudeSessionId: 'c1', status: { state: 'exited', exitCode: 0 } });
    expect(past).toEqual([
      {
        claudeSessionId: 'c1',
        title: 'claude',
        cwd: '/w',
        itemId: null,
        handoff: null,
        endedAt: '2026-12-07T12:00:00.000Z',
        lastStatus: { state: 'stopped', outcome: 'done', line: 'done: hello' },
      },
    ]);
  });

  it('starts a Claude session with no prompt as waiting for input', () => {
    const { manager } = setup();
    expect(manager.spawn({ profile: { kind: 'claude' }, cwd: '/w', cols: 80, rows: 24 }).status).toEqual({
      state: 'stopped',
      outcome: null,
      line: null,
    });
  });

  it('closes a session: kills it, forgets it and removes its worktree when clean', async () => {
    const worktree = { repoDir: '/repo', path: '/data/worktrees/t1' };
    const launch: ItemLaunch = {
      title: 'Review: PR',
      cwd: worktree.path,
      prompt: 'Read the brief in /b.md and follow it.',
      claudeArgs: ['--disallowedTools=Bash(git push:*)'],
      itemId: 'github-pr:o/r#7' as ItemId,
      handoff: 'review',
      worktree,
    };
    const { manager, deps, ptys, launches } = setup({ items: { prepare: vi.fn(async () => launch) } });

    const session = await manager.handoff({ itemId: launch.itemId, kind: 'review', cols: 80, rows: 24 });
    expect(session).toMatchObject({
      title: 'Review: PR',
      cwd: worktree.path,
      handoff: 'review',
      itemId: launch.itemId,
    });
    expect(launches[0]!.args.slice(-3)).toEqual([
      '--disallowedTools=Bash(git push:*)',
      '--',
      'Read the brief in /b.md and follow it.',
    ]);

    await manager.kill(session!.id);

    expect(ptys[0]!.killed).toBe(true);
    expect(manager.list()).toEqual([]);
    expect(deps.forgetEvents).toHaveBeenCalledWith(session!.id);
    expect(deps.worktrees.removeIfClean).toHaveBeenCalledWith(worktree);
  });

  it('returns null when the owner cancels the folder picker', async () => {
    const { manager, launches } = setup();
    expect(await manager.openItemInClaude({ itemId: 'jira:X-1' as ItemId, cols: 80, rows: 24 })).toBeNull();
    expect(launches).toEqual([]);
  });

  it('resumes a past session in its folder with its hand-off flags, once', () => {
    const { manager, past, launches } = setup();
    past.push({
      claudeSessionId: 'c9',
      title: 'Investigate: bug',
      cwd: '/repo',
      itemId: 'jira:X-1' as ItemId,
      handoff: 'investigate',
      endedAt: '2026-12-07T11:00:00.000Z' as IsoDate,
      lastStatus: { state: 'stopped', outcome: 'done', line: 'done: found it' },
    });

    expect(manager.listPast().map((p) => p.claudeSessionId)).toEqual(['c9']);
    const session = manager.resume({ claudeSessionId: 'c9', cols: 80, rows: 24 });

    expect(session).toMatchObject({
      title: 'Investigate: bug',
      cwd: '/repo',
      claudeSessionId: 'c9',
      handoff: 'investigate',
    });
    expect(launches[0]!.args).toEqual([
      '--settings',
      '/data/hooks.json',
      '--resume',
      'c9',
      expect.stringMatching(/^--disallowedTools=Edit,Write,NotebookEdit,/),
    ]);
    expect(manager.listPast()).toEqual([]);
    expect(manager.resume({ claudeSessionId: 'c9', cols: 80, rows: 24 })).toBe(session);
    expect(launches).toHaveLength(1);
  });

  it('hides and refuses past sessions whose folder is gone', () => {
    const { manager, past } = setup();
    past.push({
      claudeSessionId: 'c2',
      title: 'Review: PR',
      cwd: '/gone/worktree',
      itemId: null,
      handoff: 'review',
      endedAt: '2026-12-07T11:00:00.000Z' as IsoDate,
      lastStatus: { state: 'stopped', outcome: 'done', line: 'done: ok' },
    });

    expect(manager.listPast()).toEqual([]);
    expect(() => manager.resume({ claudeSessionId: 'c2', cols: 80, rows: 24 })).toThrow("the session's folder is gone");
  });

  it('records live Claude sessions on quit and kills every pty', () => {
    const { manager, ptys, past } = setup();
    const claude = manager.spawn({ profile: { kind: 'claude' }, cwd: '/w', cols: 80, rows: 24 });
    manager.spawn({ profile: { kind: 'shell' }, cwd: '/w', cols: 80, rows: 24 });
    manager.applyHookEvent(claude.id, { event: 'Notification', claudeSessionId: 'c3', message: 'ignored while idle' });
    manager.applyHookEvent(claude.id, { event: 'UserPromptSubmit', claudeSessionId: 'c3' });

    manager.killAll();

    expect(ptys.every((pty) => pty.killed)).toBe(true);
    expect(past.map((p) => [p.claudeSessionId, p.lastStatus])).toEqual([['c3', { state: 'working' }]]);
  });
});
