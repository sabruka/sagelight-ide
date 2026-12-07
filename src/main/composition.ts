// The single composition root: the only module that names concrete infra classes.
//
// One block per area, each with a matching import group above. Edit only your area's block and
// import group. Blocks run top to bottom, so a block may use values built by the blocks above it.
// Push anything that must be released on quit (ptys, watchers, db handles) onto `disposers`.

// ---- settings
import { safeStorage } from 'electron';
import Store from 'electron-store';
import type { AgentCatalog, ItemLookup, SettingsStore } from './domain/ports';
import { registerSettingsIpc } from './ipc/settings';
import { execFileText } from './infra/github/exec';
import { PersistentSettingsStore } from './infra/settings/persistent-settings-store';
import { checkPrerequisites } from './infra/settings/prerequisites';
import { claudeExecutablePath } from './paths';

// ---- agents
import { registerAgentsIpc } from './ipc/agents';
import { pendingAgentCatalog } from './infra/agents/pending-agent-catalog';

// ---- inbox
import { app } from 'electron';
import { join } from 'node:path';
import { IPC } from '@shared/ipc';
import { HeuristicPrioritizer } from './domain/heuristic';
import { InboxService } from './domain/inbox-service';
import { broadcast } from './ipc/broadcast';
import { registerInboxIpc } from './ipc/inbox';
import { ClaudeJiraSource } from './infra/claude/claude-jira-source';
import { ClaudePrioritizer } from './infra/claude/claude-prioritizer';
import { ClaudeSlackSource } from './infra/claude/claude-slack-source';
import { claudeOff, SdkClaudeRunner } from './infra/claude/sdk-claude-runner';
import type { ClaudeRunner } from './domain/ports';
import { GhSource } from './infra/github/gh-source';
import { openDatabase } from './infra/sqlite/database';
import { SqliteFeedbackStore } from './infra/sqlite/sqlite-feedback-store';
import { SqliteInboxRepository } from './infra/sqlite/sqlite-inbox-repository';
import { SqliteItemStateStore } from './infra/sqlite/sqlite-item-state-store';

// ---- feedback
import { registerFeedbackIpc } from './ipc/feedback';

// ---- itemState
import { registerItemStateIpc } from './ipc/itemState';

// ---- terminals
import { registerTerminalsIpc } from './ipc/terminals';

export interface Composition {
  /** Releases everything the areas hold. Called once, on quit. */
  dispose(): void;
}

export function compose(): Composition {
  const disposers: Array<() => void> = [];

  // ======================================================================== settings
  const settingsStore = new PersistentSettingsStore(new Store({ name: 'settings' }), safeStorage);
  const settings: SettingsStore = settingsStore;
  registerSettingsIpc({
    settings,
    checkPrerequisites: () => checkPrerequisites({ exec: execFileText, bundledClaude: claudeExecutablePath }),
  });

  // ======================================================================== agents
  const agentCatalog: AgentCatalog = pendingAgentCatalog; // placeholder: replaced by the agents area
  registerAgentsIpc({});

  // ======================================================================== inbox
  const db = openDatabase(join(app.getPath('userData'), 'sagelight.db'));
  disposers.push(() => db.close());
  const clock = { now: () => new Date() };
  // e2e runs set SAGELIGHT_CLAUDE=off, so a refresh never starts Claude Code or bills the owner.
  const runner: ClaudeRunner =
    process.env.SAGELIGHT_CLAUDE === 'off'
      ? claudeOff
      : new SdkClaudeRunner({
          settings,
          executablePath: claudeExecutablePath,
          onUsage: (u) =>
            console.info(
              `[claude] ${u.model}: ${u.durationMs} ms, $${u.costUsd.toFixed(2)}, ${u.turns} turns, denied: ${u.deniedTools.join(', ') || 'none'}`,
            ),
        });
  const claude = { runner, catalog: agentCatalog, settings, clock };
  const inbox = new InboxService({
    sources: [
      { source: new GhSource(), cost: 'free' },
      { source: new ClaudeJiraSource(claude), cost: 'claude' },
      { source: new ClaudeSlackSource(claude), cost: 'claude' },
    ],
    prioritizer: new ClaudePrioritizer(claude),
    fallback: new HeuristicPrioritizer(clock),
    repository: new SqliteInboxRepository(db),
    feedbackStore: new SqliteFeedbackStore(db),
    itemStateStore: new SqliteItemStateStore(db),
    clock,
    publish: (snapshot) => broadcast(IPC.inbox.snapshot, snapshot),
    autoRefresh: settings.get().autoRefresh,
  });
  disposers.push(settingsStore.onChanged((next) => inbox.settingsChanged(next.autoRefresh)));
  disposers.push(() => inbox.dispose());
  inbox.start();
  const itemLookup: ItemLookup = inbox;
  registerInboxIpc({ inbox });

  // ======================================================================== feedback
  registerFeedbackIpc({ inbox });

  // ======================================================================== itemState
  registerItemStateIpc({ inbox });

  // ======================================================================== terminals
  void settings;
  void agentCatalog;
  void itemLookup;
  registerTerminalsIpc({});

  return {
    dispose: () => {
      for (const dispose of disposers.reverse()) dispose();
    },
  };
}
