import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ItemId, WorkspaceSnapshot } from '@shared/domain';
import { SUBMIT_DELAY_MS } from './claude-hooks';
import { InMemorySpaceStore, JsonSpaceStore, Workspace, type Pty, type PtySpawn, type StoredSpace } from './workspace';

/** A pty that records what it was asked and lets the test print, exit, and see input. */
class FakePty implements Pty {
  written = '';
  size: [number, number] = [80, 24];
  killed = false;
  private data: ((data: string) => void)[] = [];
  private exit: ((code: number) => void)[] = [];
  constructor(readonly options: Parameters<PtySpawn>[0]) {}
  onData(listener: (data: string) => void) {
    this.data.push(listener);
  }
  onExit(listener: (code: number) => void) {
    this.exit.push(listener);
  }
  write(data: string) {
    this.written += data;
  }
  resize(cols: number, rows: number) {
    this.size = [cols, rows];
  }
  kill() {
    this.killed = true;
    this.end(0);
  }
  print(data: string) {
    for (const listener of this.data) listener(data);
  }
  end(code: number) {
    for (const listener of this.exit) listener(code);
  }
}

function setup(store = new InMemorySpaceStore(), itemOf?: (spaceId: string) => ItemId | undefined) {
  const ptys: FakePty[] = [];
  const snapshots: WorkspaceSnapshot[] = [];
  const output: [string, string][] = [];
  let ids = 0;
  const workspace = new Workspace({
    spawn: (options) => {
      const pty = new FakePty(options);
      ptys.push(pty);
      return pty;
    },
    store,
    eventsDir: '/events',
    newId: () => `id${++ids}`,
    env: () => ({ PATH: '/usr/bin' }),
    shell: '/bin/zsh',
    changed: (snapshot) => snapshots.push(snapshot),
    output: (terminalId, data) => output.push([terminalId, data]),
    itemOf,
  });
  return { workspace, ptys, snapshots, output, store };
}

const launch = { title: 'PLAT-482', folder: '/Users/me/git/web', argv: ['/bin/claude', '--', 'Fix it'] };

describe('Workspace', () => {
  it('opens Claude in a new Space, in the folder, with a session id and the hooks, and calls it working', () => {
    const { workspace, ptys } = setup();
    const spaceId = workspace.openClaude(launch);

    expect(ptys[0]!.options).toMatchObject({ cwd: '/Users/me/git/web', env: { PATH: '/usr/bin' } });
    expect(ptys[0]!.options.argv.slice(0, 3)).toEqual(['/bin/claude', '--session-id', 'id2']);
    expect(ptys[0]!.options.argv.slice(-2)).toEqual(['--', 'Fix it']);
    expect(workspace.snapshot().spaces).toEqual([
      {
        id: spaceId,
        name: 'PLAT-482',
        folder: '/Users/me/git/web',
        agent: 'working',
        resumable: true,
        tabs: [{ id: 'id3', kind: 'claude', title: 'Claude', alive: true }],
      },
    ]);
  });

  it('adds a shell tab in the Space folder, and forwards input, resizes and output', () => {
    const { workspace, ptys, output } = setup();
    const spaceId = workspace.openClaude(launch);
    const shell = workspace.addShell(spaceId);

    expect(ptys[1]!.options).toMatchObject({ argv: ['/bin/zsh'], cwd: '/Users/me/git/web' });
    workspace.write(shell, 'ls\r');
    workspace.resize(shell, 120, 40);
    ptys[1]!.print('README.md\r\n');
    expect(ptys[1]!.written).toBe('ls\r');
    expect(ptys[1]!.size).toEqual([120, 40]);
    expect(output).toEqual([[shell, 'README.md\r\n']]);
    expect(workspace.attach(shell)).toBe('README.md\r\n');
    expect(workspace.snapshot().spaces[0]!.tabs.map((tab) => tab.title)).toEqual(['Claude', 'Terminal 1']);
  });

  it('marks the agent ended when Claude exits, and resumes the same session in the same folder', () => {
    const { workspace, ptys } = setup();
    const spaceId = workspace.openClaude(launch);
    ptys[0]!.end(0);
    expect(workspace.snapshot().spaces[0]).toMatchObject({ agent: 'ended', tabs: [{ alive: false }] });
    expect(workspace.isRunning(spaceId)).toBe(false);

    workspace.resume(spaceId);

    expect(ptys[1]!.options.argv.slice(0, 3)).toEqual(['/bin/claude', '--resume', 'id2']);
    expect(ptys[1]!.options.cwd).toBe('/Users/me/git/web');
    expect(workspace.isRunning(spaceId)).toBe(true);
    expect(workspace.snapshot().spaces[0]).toMatchObject({ agent: 'idle', tabs: [{ kind: 'claude', alive: true }] });
  });

  it('follows Claude through its hook events', () => {
    const { workspace } = setup();
    const spaceId = workspace.openClaude(launch);
    const claude = workspace.snapshot().spaces[0]!.tabs[0]!.id;

    workspace.hookEvent(claude, { hook_event_name: 'Notification' });
    expect(workspace.snapshot().spaces[0]!.agent).toBe('waiting');
    workspace.hookEvent(claude, { hook_event_name: 'Stop' });
    expect(workspace.snapshot().spaces[0]!.agent).toBe('done');
    workspace.hookEvent('unknown-terminal', { hook_event_name: 'UserPromptSubmit' });
    expect(workspace.snapshot().spaces[0]!.agent).toBe('done');
    expect(spaceId).toBeTruthy();
  });

  it('remembers where each Space was and its item, so after a restart it is listed as ended and resumable', () => {
    const store = new InMemorySpaceStore();
    const first = setup(store);
    const spaceId = first.workspace.openClaude({ ...launch, itemId: 'jira:PLAT-482' as ItemId });
    first.workspace.dispose();
    expect(first.ptys[0]!.killed).toBe(true);

    const { workspace } = setup(store);
    expect(workspace.snapshot().spaces).toEqual([
      {
        id: spaceId,
        name: 'PLAT-482',
        folder: '/Users/me/git/web',
        agent: 'ended',
        resumable: true,
        tabs: [],
        itemId: 'jira:PLAT-482',
      },
    ]);
    expect(workspace.has(spaceId)).toBe(true);
  });

  it('on launch, reopens each Space whose Claude was still going, telling one cut off mid-work to continue', () => {
    const store = new InMemorySpaceStore();
    const first = setup(store);
    const working = first.workspace.openClaude({ ...launch, title: 'working' });
    const waiting = first.workspace.openClaude({ ...launch, title: 'waiting' });
    const exited = first.workspace.openClaude({ ...launch, title: 'exited' });
    const [, waitingClaude] = first.workspace.snapshot().spaces.map((space) => space.tabs[0]!.id);
    first.workspace.hookEvent(waitingClaude!, { hook_event_name: 'Notification' });
    first.ptys[2]!.end(0);
    first.workspace.dispose();

    const { workspace, ptys } = setup(store);
    expect(workspace.snapshot().spaces.map((space) => space.agent)).toEqual(['ended', 'ended', 'ended']);
    expect(workspace.resumeInterrupted()).toBe(2);

    expect(ptys.map((pty) => pty.options.argv[2])).toEqual([store.load()[0]!.sessionId, store.load()[1]!.sessionId]);
    expect(ptys[0]!.options.argv.slice(1, 2)).toEqual(['--resume']);
    expect(ptys[0]!.options.argv.slice(-2)).toEqual(['--', 'Please continue.']);
    expect(ptys[1]!.options.argv).not.toContain('Please continue.');
    expect(workspace.isRunning(working)).toBe(true);
    expect(workspace.isRunning(waiting)).toBe(true);
    expect(workspace.isRunning(exited)).toBe(false);
    expect(workspace.snapshot().spaces.map((space) => space.agent)).toEqual(['working', 'idle', 'ended']);
  });

  it('links a Space saved before it named its item to the item its launch was for, and keeps the link', () => {
    const store = new InMemorySpaceStore();
    store.save([{ id: 'old', name: 'GG-1300', folder: '/Users/me/git/web', sessionId: 's1', agent: 'idle' }]);
    const launched: Record<string, ItemId> = { old: 'jira:GG-1300' as ItemId };

    const { workspace } = setup(store, (spaceId) => launched[spaceId]);

    expect(workspace.snapshot().spaces.map((space) => space.itemId)).toEqual(['jira:GG-1300']);
    workspace.openClaude(launch);
    expect(store.load()[0]!.itemId).toBe('jira:GG-1300');
  });

  it('reopens nothing from a file written before agent states were remembered, or a Claude whose tab was closed', () => {
    const store = new InMemorySpaceStore();
    store.save([{ id: 's1', name: 'old', folder: '/Users/me/git/web', sessionId: 'abc' }]);
    const first = setup(store);
    const closed = first.workspace.openClaude(launch);
    first.workspace.closeTab(first.workspace.snapshot().spaces[1]!.tabs[0]!.id);
    first.workspace.dispose();

    const { workspace, ptys } = setup(store);
    expect(workspace.resumeInterrupted()).toBe(0);
    expect(ptys).toEqual([]);
    expect(workspace.has(closed)).toBe(true);
  });

  describe('send', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    /** A Space whose Claude has started, so its turn is over. */
    function started() {
      const setUp = setup();
      const spaceId = setUp.workspace.openClaude(launch);
      const claude = setUp.workspace.snapshot().spaces[0]!.tabs[0]!.id;
      setUp.workspace.hookEvent(claude, { hook_event_name: 'SessionStart' });
      return { ...setUp, spaceId, claude };
    }

    it('types the message at the prompt of a Claude whose turn is over, then presses Enter on its own', () => {
      vi.useFakeTimers();
      const { workspace, ptys, spaceId } = started();

      expect(workspace.send(spaceId, 'Look at the comments')).toBe(true);
      expect(ptys[0]!.written).toBe('Look at the comments');
      vi.advanceTimersByTime(SUBMIT_DELAY_MS);
      expect(ptys[0]!.written).toBe('Look at the comments\r');
    });

    it('takes a message after Claude stops, and while it waits idle, but not mid-turn', () => {
      vi.useFakeTimers();
      const { workspace, ptys, spaceId, claude } = started();
      workspace.hookEvent(claude, { hook_event_name: 'UserPromptSubmit' });
      expect(workspace.send(spaceId, 'one')).toBe(false);
      workspace.hookEvent(claude, { hook_event_name: 'PreToolUse' });
      // A permission prompt mid-turn.
      workspace.hookEvent(claude, { hook_event_name: 'Notification' });
      expect(workspace.send(spaceId, 'two')).toBe(false);
      expect(ptys[0]!.written).toBe('');

      workspace.hookEvent(claude, { hook_event_name: 'Stop' });
      // Its prompt sat idle a while.
      workspace.hookEvent(claude, { hook_event_name: 'Notification' });
      expect(workspace.send(spaceId, 'three')).toBe(true);
      expect(ptys[0]!.written).toBe('three');
    });

    it('types one message per turn: a second waits until Claude has taken the first', () => {
      const { workspace, spaceId, claude } = started();
      workspace.send(spaceId, 'one');
      expect(workspace.send(spaceId, 'two')).toBe(false);
      workspace.hookEvent(claude, { hook_event_name: 'UserPromptSubmit' });
      workspace.hookEvent(claude, { hook_event_name: 'Stop' });
      expect(workspace.send(spaceId, 'two')).toBe(true);
    });

    it('takes no message between a session ending and the next starting, as /clear does', () => {
      const { workspace, ptys, spaceId, claude } = started();
      workspace.hookEvent(claude, { hook_event_name: 'SessionEnd' });
      expect(workspace.send(spaceId, 'one')).toBe(false);
      workspace.hookEvent(claude, { hook_event_name: 'SessionStart' });
      expect(workspace.send(spaceId, 'two')).toBe(true);
      expect(ptys[0]!.written).toBe('two');
    });

    it('reopens an ended Claude on its conversation with the message', () => {
      const { workspace, ptys, spaceId } = started();
      ptys[0]!.end(0);

      expect(workspace.send(spaceId, 'Look at the comments')).toBe(true);

      expect(ptys[1]!.options.argv.slice(0, 3)).toEqual(['/bin/claude', '--resume', 'id2']);
      expect(ptys[1]!.options.argv.slice(-2)).toEqual(['--', 'Look at the comments']);
      expect(workspace.snapshot().spaces[0]!.agent).toBe('working');
    });

    it('presses no Enter once Claude has exited', () => {
      vi.useFakeTimers();
      const { workspace, ptys, spaceId } = started();
      workspace.send(spaceId, 'one');
      ptys[0]!.end(0);
      vi.advanceTimersByTime(SUBMIT_DELAY_MS);
      expect(ptys[0]!.written).toBe('one');
    });
  });

  it('closes a tab, and a whole Space, killing what runs there and forgetting the Space', () => {
    const { workspace, ptys, store } = setup();
    const spaceId = workspace.openClaude(launch);
    const shell = workspace.addShell(spaceId);
    workspace.closeTab(shell);
    expect(ptys[1]!.killed).toBe(true);
    expect(workspace.snapshot().spaces[0]!.tabs.map((tab) => tab.kind)).toEqual(['claude']);

    workspace.closeSpace(spaceId);
    expect(ptys[0]!.killed).toBe(true);
    expect(workspace.snapshot().spaces).toEqual([]);
    expect(store.load()).toEqual([]);
  });
});

describe('JsonSpaceStore', () => {
  it("keeps each Space's item through the file, and reads a Space saved before Spaces kept one", () => {
    const dir = mkdtempSync(join(tmpdir(), 'sagelight-spaces-'));
    try {
      const file = join(dir, 'spaces.json');
      const old: StoredSpace = { id: 's1', name: 'PLAT-1', folder: '/git/web', sessionId: 'c1', agent: 'done' };
      writeFileSync(file, JSON.stringify([old]));
      const store = new JsonSpaceStore(file);
      expect(store.load()).toEqual([old]);

      const opened: StoredSpace = { ...old, id: 's2', itemId: 'jira:PLAT-2' as ItemId };
      store.save([...store.load(), opened]);
      expect(new JsonSpaceStore(file).load()).toEqual([old, opened]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
