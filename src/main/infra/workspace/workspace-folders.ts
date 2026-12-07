import { join } from 'node:path';
import type { AppSettings, IntakeItem } from '@shared/domain';
import type { SettingsStore } from '../../domain/ports';

export type CwdResolution =
  | { kind: 'found'; cwd: string }
  /** Ask the owner; remember the answer under `saveAs` (null for items with no workspace key, such as Slack). */
  | { kind: 'pick'; saveAs: string | null };

/** Where to work on an item: the workspace map, then `<projectsDir>/<repo name>`, then ask. */
export function resolveCwd(
  item: Pick<IntakeItem, 'workspaceKey'>,
  settings: Pick<AppSettings, 'workspaceMap' | 'projectsDir'>,
  exists: (path: string) => boolean,
): CwdResolution {
  const key = item.workspaceKey;
  if (key === null) return { kind: 'pick', saveAs: null };
  const mapped = settings.workspaceMap[key];
  if (mapped && exists(mapped)) return { kind: 'found', cwd: mapped };
  const repoName = key.split('/').at(-1);
  if (settings.projectsDir && repoName) {
    const candidate = join(settings.projectsDir, repoName);
    if (exists(candidate)) return { kind: 'found', cwd: candidate };
  }
  return { kind: 'pick', saveAs: key };
}

export interface WorkspaceFoldersDeps {
  settings: SettingsStore;
  /** desktop.pickFolder in production. Null when the owner cancels. */
  pickFolder: (title: string) => Promise<string | null>;
  exists: (path: string) => boolean;
}

/** Resolves an item's folder, asking the owner once per workspace key and saving the answer to the workspace map. */
export class WorkspaceFolders {
  constructor(private readonly deps: WorkspaceFoldersDeps) {}

  /** Null when the owner cancels the folder picker. */
  async folderFor(item: IntakeItem): Promise<string | null> {
    const resolution = resolveCwd(item, this.deps.settings.get(), this.deps.exists);
    if (resolution.kind === 'found') return resolution.cwd;
    const picked = await this.deps.pickFolder(`Choose the folder for ${item.workspaceKey ?? item.title}`);
    if (picked !== null && resolution.saveAs !== null) {
      const { workspaceMap } = this.deps.settings.get();
      this.deps.settings.update({ workspaceMap: { ...workspaceMap, [resolution.saveAs]: picked } });
    }
    return picked;
  }
}
