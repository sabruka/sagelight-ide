import {
  constants,
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { watch, type FSWatcher } from 'chokidar';
import { isAgentFileName, parseAgentFile } from '@shared/agent-file';
import { CORE_AGENTS, type AgentDefinition, type AgentFile, type CoreAgentName } from '@shared/domain';
import type { AgentCatalog, AgentFileStore, SettingsStore } from '../../domain/ports';

export interface FsAgentCatalogDeps {
  settings: SettingsStore;
  /** The folder used when `settings.agentsDir` is null: `<userData>/agents`. */
  userDataDir: string;
  /** The default agent files shipped with the app. */
  bundledDir: string;
}

type Listener = (agents: readonly AgentFile[]) => void;

/**
 * The owner's agents folder: seeded with the bundled defaults, watched for outside edits, and
 * mirrored in memory. Follows `settings.agentsDir`: the next call after it changes moves to the new folder.
 */
export class FsAgentCatalog implements AgentCatalog, AgentFileStore {
  private readonly files = new Map<string, AgentFile>();
  private readonly listeners = new Set<Listener>();
  private watchedDir: string | null = null;
  private watcher: FSWatcher | null = null;
  private watching: Promise<void> = Promise.resolve();

  constructor(private readonly deps: FsAgentCatalogDeps) {
    this.sync();
  }

  get dir(): string {
    return this.sync();
  }

  list(): readonly AgentFile[] {
    this.sync();
    return this.snapshot();
  }

  core(name: CoreAgentName): AgentDefinition {
    const owned = this.list().find((file) => file.valid && file.definition.name === name);
    if (owned?.valid) return owned.definition;
    const fileName = `${name}.md`;
    const bundled = parseAgentFile(fileName, readFileSync(join(this.deps.bundledDir, fileName), 'utf8'));
    if (!bundled.valid) throw new Error(`bundled agent ${fileName} is invalid: ${bundled.error}`);
    return bundled.definition;
  }

  extras(): readonly AgentDefinition[] {
    const core: readonly string[] = CORE_AGENTS;
    return this.list().flatMap((file) => (file.valid && !core.includes(file.definition.name) ? [file.definition] : []));
  }

  onChanged(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  save(fileName: string, content: string): AgentFile {
    const path = this.pathOf(fileName);
    const temp = join(this.dir, `.${fileName}.tmp`);
    writeFileSync(temp, content);
    renameSync(temp, path);
    return this.put(fileName, path, content);
  }

  remove(fileName: string): void {
    rmSync(this.pathOf(fileName), { force: true });
    if (this.files.delete(fileName)) this.emit();
  }

  /** Resolves once the watcher reports outside edits. */
  whenWatching(): Promise<void> {
    return this.watching;
  }

  async close(): Promise<void> {
    await this.watcher?.close();
  }

  /** Points the catalog at the folder the settings name, if it is not there already. Returns that folder. */
  private sync(): string {
    const dir = this.deps.settings.get().agentsDir ?? join(this.deps.userDataDir, 'agents');
    if (dir === this.watchedDir) return dir;

    void this.watcher?.close();
    this.watchedDir = dir;
    mkdirSync(dir, { recursive: true });
    seed(this.deps.bundledDir, dir);

    this.files.clear();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && isAgentFileName(entry.name)) this.read(join(dir, entry.name));
    }

    const watcher = watch(dir, { ignoreInitial: true, depth: 0 });
    const onFile = (path: string) => {
      if (this.watchedDir === dir && isAgentFileName(basename(path)) && this.read(path)) this.emit();
    };
    watcher.on('add', onFile).on('change', onFile).on('unlink', onFile);
    this.watching = new Promise((resolve) => watcher.once('ready', resolve));
    this.watcher = watcher;

    this.emit();
    return dir;
  }

  /** Brings one file's entry in line with the disk. Returns whether it changed. */
  private read(path: string): boolean {
    const fileName = basename(path);
    let content: string;
    try {
      content = readFileSync(path, 'utf8');
    } catch {
      return this.files.delete(fileName);
    }
    if (this.files.get(fileName)?.content === content) return false;
    this.files.set(fileName, parseAgentFile(fileName, content, path));
    return true;
  }

  private put(fileName: string, path: string, content: string): AgentFile {
    const file = parseAgentFile(fileName, content, path);
    this.files.set(fileName, file);
    this.emit();
    return file;
  }

  private pathOf(fileName: string): string {
    if (!isAgentFileName(fileName)) {
      throw new Error(
        `invalid agent file name "${fileName}": use lowercase letters, digits and hyphens, ending in .md`,
      );
    }
    return join(this.dir, fileName);
  }

  private snapshot(): readonly AgentFile[] {
    return [...this.files.values()].sort((a, b) => a.fileName.localeCompare(b.fileName));
  }

  private emit(): void {
    const agents = this.snapshot();
    for (const listener of this.listeners) listener(agents);
  }
}

/** Copies each bundled agent the folder lacks. Never overwrites, so it is safe to run on every start. */
function seed(bundledDir: string, dir: string): void {
  for (const fileName of readdirSync(bundledDir).filter(isAgentFileName)) {
    try {
      copyFileSync(join(bundledDir, fileName), join(dir, fileName), constants.COPYFILE_EXCL);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}
