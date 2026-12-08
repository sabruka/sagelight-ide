// Start and the hand-offs: find the repo for an item, let the owner confirm it, then open Claude in their terminal app.
// The terminal app owns the session from there on.

import type {
  IntakeItem,
  ItemId,
  LaunchPlan,
  LaunchPurpose,
  LaunchResult,
  LaunchToken,
  TerminalApp,
} from '@shared/domain';
import { JIRA_KEY } from '../../domain/metadata';
import type { ItemLookup, LaunchAdvice, LaunchAdvisor, LocalRepo, SettingsStore } from '../../domain/ports';
import { briefPrompt, purposeLabel, renderBrief, writeBrief } from './briefs';
import { CLAUDE_FLAGS } from './claude-flags';
import { tildify } from './repos';
import type { TerminalAppLauncher } from './terminal-apps';

/** Start covers Jira tickets (the owner's skill) and Slack messages (Claude's prompt); Investigate covers Jira. */
export function offersLaunch(item: Pick<IntakeItem, 'kind'>, purpose: LaunchPurpose): boolean {
  return purpose === 'pick-up' ? item.kind === 'jira' || item.kind === 'slack' : item.kind === 'jira';
}

export interface LaunchServiceDeps {
  items: ItemLookup;
  settings: Pick<SettingsStore, 'get' | 'update'>;
  advisor: LaunchAdvisor;
  /** The repos in the given folders (`settings.repoFolders`). */
  repos: (roots: readonly string[]) => LocalRepo[];
  apps: Readonly<Record<TerminalApp, TerminalAppLauncher>>;
  /** desktop.pickFolder in production. Null when the owner cancels. */
  pickFolder: (title: string) => Promise<string | null>;
  exists: (path: string) => boolean;
  /** The `claude` the terminal app runs: an absolute path, so the owner's shell aliases do not matter. */
  claudeBinary: string;
  briefsDir: string;
  newToken: () => LaunchToken;
  home: string;
  /** How long Claude may take to pick the repo. */
  adviceTimeoutMs?: number;
}

interface Pending {
  plan: LaunchPlan;
  item: IntakeItem;
  prompt: string;
}

/** Plans the owner walked away from are dropped, oldest first, past this many. */
const MAX_PENDING = 20;
const ADVICE_TIMEOUT_MS = 90_000;

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function launchTitle(item: IntakeItem, purpose: LaunchPurpose): string {
  if (purpose !== 'pick-up') return `${purposeLabel(purpose)}: ${item.title}`;
  return item.kind === 'jira' ? item.externalId : item.title;
}

export class LaunchService {
  private readonly pending = new Map<LaunchToken, Pending>();

  constructor(private readonly deps: LaunchServiceDeps) {}

  /** Finds the folder and prepares the prompt. Opens nothing until the owner confirms. */
  async plan(itemId: ItemId, purpose: LaunchPurpose): Promise<LaunchPlan> {
    const item = this.deps.items.get(itemId);
    if (!item) throw new Error(`That item is no longer in Intake.`);
    if (!offersLaunch(item, purpose)) throw new Error(`${purposeLabel(purpose)} doesn't work on ${item.kind} items.`);
    const skill = purpose === 'pick-up' && item.kind === 'jira';
    // The key lands in Claude's prompt, so it must be a bare Jira key and nothing more.
    if (skill && !JIRA_KEY.test(item.externalId)) throw new Error(`not a Jira key: ${item.externalId}`);

    const settings = this.deps.settings.get();
    const token = this.deps.newToken();
    const advice = await this.advise(item, purpose, !skill);
    const prompt = skill
      ? `${settings.pickUpSkill} ${item.externalId}`
      : (advice.prompt ?? briefPrompt(writeBrief(this.deps.briefsDir, token, renderBrief(item, purpose))));
    const plan: LaunchPlan = {
      token,
      itemId,
      purpose,
      title: launchTitle(item, purpose),
      folder: advice.folder,
      folderLabel: advice.folder === null ? null : tildify(advice.folder, this.deps.home),
      why: advice.why,
      app: settings.terminalApp,
    };
    this.remember({ plan, item, prompt });
    return plan;
  }

  /** Opens Claude in the plan's folder. */
  async launch(token: LaunchToken): Promise<LaunchResult> {
    const pending = this.take(token);
    if (pending.plan.folder === null) throw new Error('No folder to open yet. Use Select Path.');
    return this.open(pending, pending.plan.folder);
  }

  /** Asks for a folder, saves it for the item's project or repo, and opens Claude there. Null if cancelled. */
  async launchElsewhere(token: LaunchToken): Promise<LaunchResult | null> {
    const pending = this.take(token);
    const picked = await this.deps.pickFolder(`Choose the folder for ${pending.plan.title}`);
    if (picked === null) return null;
    const key = pending.item.workspaceKey;
    if (key !== null) {
      const { workspaceMap } = this.deps.settings.get();
      this.deps.settings.update({ workspaceMap: { ...workspaceMap, [key]: picked } });
    }
    return this.open(pending, picked);
  }

  discard(token: LaunchToken): void {
    this.pending.delete(token);
  }

  /**
   * Claude picks among the owner's repos, with the folders they picked before as hints. When it cannot run, or finds
   * nothing, the folder saved for the item's project or repo stands in.
   */
  private async advise(item: IntakeItem, purpose: LaunchPurpose, wantsPrompt: boolean): Promise<LaunchAdvice> {
    const { repoFolders, workspaceMap } = this.deps.settings.get();
    const key = item.workspaceKey;
    const saved = key === null ? undefined : workspaceMap[key];
    const fallback = saved !== undefined && this.deps.exists(saved) ? saved : null;
    const usingSaved = ` Using the folder you picked for ${key} before.`;
    const repos = this.deps.repos(repoFolders);
    if (repos.length === 0 && !wantsPrompt) {
      const none = `No git repos in ${repoFolders.join(', ') || 'the repo folders (Settings → Start)'}.`;
      return { folder: fallback, why: fallback ? `${none}${usingSaved}` : none, prompt: null };
    }
    try {
      const signal = AbortSignal.timeout(this.deps.adviceTimeoutMs ?? ADVICE_TIMEOUT_MS);
      const advice = await this.deps.advisor.advise(
        { item, purpose, repos, savedFolders: workspaceMap, wantsPrompt },
        signal,
      );
      if (advice.folder !== null || fallback === null) return advice;
      return { ...advice, folder: fallback, why: `${advice.why}${usingSaved}` };
    } catch (error) {
      const failed = `Claude couldn't pick a repo: ${message(error)}.`;
      return { folder: fallback, why: fallback ? `${failed}${usingSaved}` : failed, prompt: null };
    }
  }

  private async open({ plan, prompt }: Pending, folder: string): Promise<LaunchResult> {
    if (!this.deps.exists(folder)) throw new Error(`${tildify(folder, this.deps.home)} doesn't exist.`);
    const argv = [this.deps.claudeBinary, ...CLAUDE_FLAGS[plan.purpose], '--', prompt];
    await this.deps.apps[plan.app].open({ token: plan.token, title: plan.title, folder, argv });
    this.pending.delete(plan.token);
    return { app: plan.app, title: plan.title, folder: tildify(folder, this.deps.home) };
  }

  private take(token: LaunchToken): Pending {
    const pending = this.pending.get(token);
    if (!pending) throw new Error('That launch expired. Press Start again.');
    return pending;
  }

  private remember(pending: Pending): void {
    this.pending.set(pending.plan.token, pending);
    for (const token of this.pending.keys()) {
      if (this.pending.size <= MAX_PENDING) break;
      this.pending.delete(token);
    }
  }
}
