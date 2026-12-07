import { describe, expect, it, vi } from 'vitest';
import type { IntakeItem } from '@shared/domain';
import { InMemorySettingsStore } from '../settings/in-memory-settings-store';
import { resolveCwd, WorkspaceFolders } from './workspace-folders';

const existing =
  (...paths: string[]) =>
  (path: string) =>
    paths.includes(path);

describe('resolveCwd', () => {
  const settings = { workspaceMap: { 'org/api': '/code/api-mapped', PLAT: '/code/platform' }, projectsDir: '/code' };

  it('uses the workspace map first', () => {
    expect(resolveCwd({ workspaceKey: 'org/api' }, settings, existing('/code/api-mapped', '/code/api'))).toEqual({
      kind: 'found',
      cwd: '/code/api-mapped',
    });
    expect(resolveCwd({ workspaceKey: 'PLAT' }, settings, existing('/code/platform'))).toEqual({
      kind: 'found',
      cwd: '/code/platform',
    });
  });

  it('falls back to <projectsDir>/<repo name> when the mapping is missing or stale', () => {
    expect(resolveCwd({ workspaceKey: 'org/api' }, settings, existing('/code/api'))).toEqual({
      kind: 'found',
      cwd: '/code/api',
    });
    expect(resolveCwd({ workspaceKey: 'org/web' }, settings, existing('/code/web'))).toEqual({
      kind: 'found',
      cwd: '/code/web',
    });
  });

  it('asks for a folder, to be saved under the key, when nothing exists', () => {
    expect(resolveCwd({ workspaceKey: 'org/web' }, settings, existing())).toEqual({ kind: 'pick', saveAs: 'org/web' });
    expect(
      resolveCwd({ workspaceKey: 'org/web' }, { workspaceMap: {}, projectsDir: null }, existing('/code/web')),
    ).toEqual({ kind: 'pick', saveAs: 'org/web' });
  });

  it('asks without saving for items that have no workspace key', () => {
    expect(resolveCwd({ workspaceKey: null }, settings, existing('/code'))).toEqual({ kind: 'pick', saveAs: null });
  });
});

describe('WorkspaceFolders', () => {
  const item = { workspaceKey: 'org/web', title: 'Fix it' } as IntakeItem;

  it('asks once, saves the pick to the workspace map, and reuses it', async () => {
    const settings = new InMemorySettingsStore({ workspaceMap: { other: '/x' } });
    const pickFolder = vi.fn(async () => '/picked/web');
    const folders = new WorkspaceFolders({ settings, pickFolder, exists: existing('/picked/web') });

    expect(await folders.folderFor(item)).toBe('/picked/web');
    expect(await folders.folderFor(item)).toBe('/picked/web');
    expect(pickFolder).toHaveBeenCalledTimes(1);
    expect(settings.get().workspaceMap).toEqual({ other: '/x', 'org/web': '/picked/web' });
  });

  it('returns null and saves nothing when the owner cancels', async () => {
    const settings = new InMemorySettingsStore();
    const folders = new WorkspaceFolders({ settings, pickFolder: async () => null, exists: existing() });

    expect(await folders.folderFor(item)).toBeNull();
    expect(settings.get().workspaceMap).toEqual({});
  });
});
