import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { PetFrames, PetSummary } from '@shared/domain';

/** `<VPET>_<ACTION>_<FRAME>.png`: the pet has no `_`, the action may, the frame is a number. */
const FRAME_FILE = /^([^_]+)_(.+)_(\d+)\.png$/i;

interface FrameFile {
  pet: string;
  action: string;
  frame: number;
  path: string;
}

/**
 * The VPets in the given folders, read afresh on every call so a pet dropped in shows up without a restart. Later
 * folders win: the owner's own folder adds pets and actions, and replaces a bundled action outright.
 */
export class PetLibrary {
  constructor(private readonly dirs: readonly string[]) {}

  list(): PetSummary[] {
    const actions = new Map<string, Set<string>>();
    for (const file of this.files()) {
      const set = actions.get(file.pet) ?? new Set<string>();
      set.add(file.action);
      actions.set(file.pet, set);
    }
    return [...actions]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, set]) => ({ id, name: id.toUpperCase(), actions: [...set].sort() }));
  }

  frames(pet: string): PetFrames {
    const byAction = new Map<string, Map<number, string>>();
    for (const file of this.files()) {
      if (file.pet !== pet) continue;
      const frames = byAction.get(file.action) ?? new Map<number, string>();
      frames.set(file.frame, file.path);
      byAction.set(file.action, frames);
    }
    return Object.fromEntries(
      [...byAction]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([action, frames]) => [
          action,
          [...frames]
            .sort(([a], [b]) => a - b)
            .map(([, path]) => `data:image/png;base64,${readFileSync(path).toString('base64')}`),
        ]),
    );
  }

  /** Every frame file, the last folder's action winning over an earlier folder's same action. */
  private files(): FrameFile[] {
    const winners = new Map<string, FrameFile[]>();
    for (const dir of this.dirs) {
      const here = new Map<string, FrameFile[]>();
      for (const path of walk(dir)) {
        const match = FRAME_FILE.exec(basename(path));
        if (!match) continue;
        const [, pet, action, frame] = match as unknown as [string, string, string, string];
        const file = { pet: pet.toLowerCase(), action: action.toLowerCase(), frame: Number(frame), path };
        const key = `${file.pet}\u0000${file.action}`;
        here.set(key, [...(here.get(key) ?? []), file]);
      }
      for (const [key, files] of here) winners.set(key, files);
    }
    return [...winners.values()].flat();
  }
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walk(path);
    return entry.isFile() ? [path] : [];
  });
}
