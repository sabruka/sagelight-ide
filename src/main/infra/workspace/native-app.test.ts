import { describe, expect, it } from 'vitest';
import type { ItemId, LaunchToken } from '@shared/domain';
import { NativeWorkspaceApp, type WorkspaceControl } from './native-app';

function fakeWorkspace(known: string[], running: string[] = [], busy: string[] = []) {
  const calls: string[] = [];
  const workspace: WorkspaceControl = {
    openClaude: ({ itemId, title, folder, argv }) => {
      calls.push(`open ${itemId} ${title} ${folder} ${argv.join(' ')}`);
      return 'space-1';
    },
    has: (id) => known.includes(id),
    isRunning: (id) => running.includes(id),
    resume: (id) => calls.push(`resume ${id}`),
    send: (id, prompt) => {
      if (busy.includes(id)) return false;
      calls.push(`send ${id} ${prompt}`);
      return true;
    },
    snapshot: () => ({
      spaces: known.map((id) => ({
        id,
        name: `name of ${id}`,
        folder: '/git/web',
        agent: 'ended',
        resumable: true,
        tabs: [],
      })),
    }),
    closeSpace: (id) => void calls.push(`close ${id}`),
  };
  return { workspace, calls };
}

describe('NativeWorkspaceApp', () => {
  it('opens Claude in a new Space for the item and shows it, returning the Space as the handle', async () => {
    const { workspace, calls } = fakeWorkspace([]);
    const revealed: string[] = [];
    const app = new NativeWorkspaceApp(workspace, (id) => revealed.push(id));

    const handle = await app.open({
      token: 't' as LaunchToken,
      itemId: 'jira:PLAT-482' as ItemId,
      title: 'PLAT-482',
      folder: '/git/web',
      argv: ['/bin/claude', '--', 'Fix it'],
    });

    expect(handle).toBe('space-1');
    expect(calls).toEqual(['open jira:PLAT-482 PLAT-482 /git/web /bin/claude -- Fix it']);
    expect(revealed).toEqual(['space-1']);
  });

  it('finds a session while its Space is remembered, running or not', async () => {
    const app = new NativeWorkspaceApp(fakeWorkspace(['space-1']).workspace, () => {});
    const found = await app.findSessions([
      { key: 'a', title: 'A', handles: ['space-0', 'space-1'] },
      { key: 'b', title: 'B', handles: ['space-9'] },
    ]);
    expect([...found]).toEqual([['a', 'space-1']]);
  });

  it('says whether Claude still runs in a Space it found', () => {
    const app = new NativeWorkspaceApp(fakeWorkspace(['space-1', 'space-2'], ['space-2']).workspace, () => {});
    expect(app.isRunning('space-1')).toBe(false);
    expect(app.isRunning('space-2')).toBe(true);
  });

  it('focuses by reopening Claude when it has ended, then showing the Space', async () => {
    const { workspace, calls } = fakeWorkspace(['space-1']);
    const revealed: string[] = [];
    await new NativeWorkspaceApp(workspace, (id) => revealed.push(id)).focus('space-1');
    expect(calls).toEqual(['resume space-1']);
    expect(revealed).toEqual(['space-1']);
  });

  it('sends a message to the Space, then shows it', async () => {
    const { workspace, calls } = fakeWorkspace(['space-1']);
    const revealed: string[] = [];
    const app = new NativeWorkspaceApp(workspace, (id) => revealed.push(id));
    expect(await app.send('space-1', 'Look at the comments')).toBe('sent');
    expect(calls).toEqual(['send space-1 Look at the comments']);
    expect(revealed).toEqual(['space-1']);
  });

  it('says a Space whose Claude is mid-turn is busy, and shows nothing', async () => {
    const { workspace, calls } = fakeWorkspace(['space-1'], ['space-1'], ['space-1']);
    const revealed: string[] = [];
    const app = new NativeWorkspaceApp(workspace, (id) => revealed.push(id));
    expect(await app.send('space-1', 'Look at the comments')).toBe('busy');
    expect(calls).toEqual([]);
    expect(revealed).toEqual([]);
  });

  it('lists its Spaces as windows, and closes one it still has', async () => {
    const { workspace, calls } = fakeWorkspace(['space-1']);
    const app = new NativeWorkspaceApp(workspace, () => {});

    expect(await app.listWindows()).toEqual([{ handle: 'space-1', title: 'name of space-1' }]);
    await app.close('space-1');
    await app.close('space-9');
    expect(calls).toEqual(['close space-1']);
  });
});
