import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { PlanProject, PlanProjectSummary, PlanProjectView } from '@shared/planning';
import { freeFileName, projectFileName } from '@shared/planning-links';
import type { PlanningStore } from '../../domain/ports';
import { projectSchema, summarySchema } from './project-schema';

/** `~` and `~/…` as the home folder. */
export function expandHome(folder: string, home = homedir()): string {
  if (folder === '~') return home;
  return folder.startsWith('~/') ? join(home, folder.slice(2)) : folder;
}

interface Found {
  fileName: string;
  raw: unknown;
}

/**
 * Planning projects as `<EPIC>_<snake_case_title>.json` files in the planning folder (Settings → Planning). The folder
 * is made on the first save. Files are written whole, through a temporary file, so a crash never leaves half a project.
 */
export class JsonProjectStore implements PlanningStore {
  constructor(private readonly folderSetting: () => string) {}

  folder(): string {
    return expandHome(this.folderSetting());
  }

  /** Every project file; a second file with an id already seen (a copy) is skipped, the first by name kept. */
  list(): PlanProjectSummary[] {
    const seen = new Set<string>();
    return this.files()
      .flatMap(({ fileName, raw }) => {
        const parsed = summarySchema.safeParse(raw);
        if (!parsed.success || seen.has(parsed.data.id)) return [];
        seen.add(parsed.data.id);
        const { id, title, epicKey } = parsed.data;
        return [{ id, title, epicKey, fileName }];
      })
      .sort((a, b) => a.title.localeCompare(b.title) || a.fileName.localeCompare(b.fileName));
  }

  load(id: string): PlanProjectView | null {
    const found = this.find(id);
    if (!found) return null;
    const parsed = projectSchema.safeParse(found.raw);
    if (!parsed.success) throw new Error(`${found.fileName} is not a project Sagelight can read.`);
    return { project: parsed.data, fileName: found.fileName };
  }

  /** Throws, leaving the file as it was, for a project `load` would refuse. */
  save(project: PlanProject): string {
    const valid = projectSchema.safeParse(project);
    if (!valid.success) {
      const issue = valid.error.issues[0];
      const where = issue?.path.join('.') || 'the project';
      throw new Error(`Sagelight did not save ${project.title}: ${where}: ${issue?.message ?? 'not valid'}.`);
    }
    const folder = this.folder();
    mkdirSync(folder, { recursive: true });
    let current = this.find(project.id)?.fileName ?? null;
    // Every .json name, parseable or not, so nothing is ever overwritten; names differing only in case are the same
    // file on macOS.
    const taken = new Set(
      this.names()
        .filter((name) => name !== current)
        .map((name) => name.toLowerCase()),
    );
    const fileName = freeFileName(projectFileName(project.title, project.epicKey), taken);
    const target = join(folder, fileName);
    if (current && current !== fileName && current.toLowerCase() === fileName.toLowerCase()) {
      // Renamed in another case (in Finder, say): move it into place, so it is replaced, never deleted.
      renameSync(join(folder, current), target);
      current = fileName;
    }
    const temp = join(folder, `.${fileName}.${process.pid}.tmp`);
    writeFileSync(temp, `${JSON.stringify(project, null, 2)}\n`, 'utf8');
    renameSync(temp, target);
    if (current && current !== fileName) rmSync(join(folder, current), { force: true });
    return fileName;
  }

  remove(id: string): boolean {
    const found = this.find(id);
    if (!found) return false;
    rmSync(join(this.folder(), found.fileName), { force: true });
    return true;
  }

  private find(id: string): Found | null {
    return this.files().find((file) => idOf(file.raw) === id) ?? null;
  }

  /** Every `.json` file name in the folder, in name order; none when the folder is missing. */
  private names(): string[] {
    try {
      return readdirSync(this.folder())
        .filter((name) => name.endsWith('.json') && !name.startsWith('.'))
        .sort();
    } catch {
      return [];
    }
  }

  /** Every `.json` file in the folder that parses as JSON, in name order. */
  private files(): Found[] {
    const folder = this.folder();
    return this.names().flatMap((fileName) => {
      try {
        return [{ fileName, raw: JSON.parse(readFileSync(join(folder, fileName), 'utf8')) as unknown }];
      } catch {
        return [];
      }
    });
  }
}

const idOf = (raw: unknown): string | null =>
  typeof raw === 'object' && raw !== null && typeof (raw as { id?: unknown }).id === 'string'
    ? (raw as { id: string }).id
    : null;
