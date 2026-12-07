import type { HandoffKind, IntakeItem, ItemId, TerminalId } from '@shared/domain';
import { JIRA_KEY } from '../../domain/metadata';
import type { ItemLookup } from '../../domain/ports';
import type { WorkspaceFolders } from '../workspace/workspace-folders';
import { briefPrompt, handoffLabel, renderBrief, writeBrief } from './briefs';
import { CLAUDE_FLAGS } from './claude-flags';

/** Why a Claude session starts on an item: the owner picked up the ticket (Start), or handed the item off. */
export type ItemPurpose = 'pick-up' | HandoffKind;

/**
 * The owner's skill that starts work on a Jira ticket, `~/.claude/commands/personal_scripts/pick-up-ticket.md`.
 * Claude Code namespaces it by its folder (the owner runs `/personal_scripts:slop-gauge` the same way), so the bare
 * `/pick-up-ticket` the owner types may not resolve in a session Sagelight starts.
 */
export const PICK_UP_SKILL = '/personal_scripts:pick-up-ticket';

/** A Claude session on an item, ready to start. */
export interface ItemLaunch {
  title: string;
  cwd: string;
  /** The pick-up skill and the ticket key, or a line naming the brief file. Never item text. */
  prompt: string;
  claudeArgs: readonly string[];
  itemId: ItemId;
  handoff: HandoffKind | null;
}

export interface ItemLauncherDeps {
  items: ItemLookup;
  folders: Pick<WorkspaceFolders, 'folderFor'>;
  briefsDir: string;
}

/** The key lands in Claude's prompt, so it must be a bare Jira key and nothing more. */
function pickUpPrompt(item: IntakeItem): string {
  if (item.kind !== 'jira') throw new Error('Start picks up Jira tickets only');
  if (!JIRA_KEY.test(item.externalId)) throw new Error(`not a Jira key: ${item.externalId}`);
  return `${PICK_UP_SKILL} ${item.externalId}`;
}

/** Prepares Claude sessions on Intake items: folder, prompt and flags. */
export class ItemLauncher {
  constructor(private readonly deps: ItemLauncherDeps) {}

  /** Null when the owner cancels the folder picker. */
  async prepare(id: TerminalId, itemId: ItemId, purpose: ItemPurpose): Promise<ItemLaunch | null> {
    const item = this.deps.items.get(itemId);
    if (!item) throw new Error(`no Intake item ${itemId}`);
    const claudeArgs = CLAUDE_FLAGS[purpose];
    if (purpose === 'pick-up') {
      const prompt = pickUpPrompt(item);
      const cwd = await this.deps.folders.folderFor(item);
      return cwd === null ? null : { title: item.externalId, cwd, prompt, claudeArgs, itemId, handoff: null };
    }
    const cwd = await this.deps.folders.folderFor(item);
    if (cwd === null) return null;
    const brief = writeBrief(this.deps.briefsDir, id, renderBrief(item, purpose));
    return {
      title: `${handoffLabel(purpose)}: ${item.title}`,
      cwd,
      prompt: briefPrompt(brief),
      claudeArgs,
      itemId,
      handoff: purpose,
    };
  }
}
