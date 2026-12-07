import { join } from 'node:path';
import type { HandoffKind, ItemId, TerminalId } from '@shared/domain';
import type { ItemLookup } from '../../domain/ports';
import type { WorkspaceFolders } from '../workspace/workspace-folders';
import { briefPrompt, purposeLabel, renderBrief, writeBrief, type ItemPurpose } from './briefs';
import { CLAUDE_FLAGS } from './claude-flags';
import type { Worktree, Worktrees } from './worktrees';

/** A Claude session on an item, ready to start. */
export interface ItemLaunch {
  title: string;
  cwd: string;
  /** Names the brief file; never contains item text. */
  prompt: string;
  claudeArgs: readonly string[];
  itemId: ItemId;
  handoff: HandoffKind | null;
  worktree: Worktree | null;
}

export interface ItemLauncherDeps {
  items: ItemLookup;
  folders: Pick<WorkspaceFolders, 'folderFor'>;
  worktrees: Worktrees;
  briefsDir: string;
  worktreesDir: string;
}

const NEEDS_WORKTREE: ReadonlySet<ItemPurpose> = new Set(['review', 'fix-checks']);

/** Prepares Claude sessions on Intake items: folder, worktree, brief and flags. */
export class ItemLauncher {
  constructor(private readonly deps: ItemLauncherDeps) {}

  /** Null when the owner cancels the folder picker. */
  async prepare(id: TerminalId, itemId: ItemId, purpose: ItemPurpose): Promise<ItemLaunch | null> {
    const item = this.deps.items.get(itemId);
    if (!item) throw new Error(`no Intake item ${itemId}`);
    const needsWorktree = NEEDS_WORKTREE.has(purpose);
    if (needsWorktree && item.kind !== 'github-pr') throw new Error(`${purposeLabel(purpose)} needs a GitHub PR`);

    const folder = await this.deps.folders.folderFor(item);
    if (folder === null) return null;
    const worktree = needsWorktree
      ? await this.deps.worktrees.addForPr(folder, join(this.deps.worktreesDir, id), item.url)
      : null;
    const brief = writeBrief(this.deps.briefsDir, id, renderBrief(item, purpose));
    return {
      title: `${purposeLabel(purpose)}: ${item.title}`,
      cwd: worktree?.path ?? folder,
      prompt: briefPrompt(brief),
      claudeArgs: CLAUDE_FLAGS[purpose],
      itemId,
      handoff: purpose === 'open' ? null : purpose,
      worktree,
    };
  }
}
