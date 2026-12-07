// The single composition root: the only module that names concrete infra classes.
//
// One block per area in compose(). Blocks run top to bottom, so a block may use values built by the blocks above it.
// Push anything that must be released on quit (ptys, watchers, db handles) onto `disposers`.

import Store from 'electron-store';
import { safeStorage, app } from 'electron';
import type { AgentCatalog, ItemLookup, SettingsStore, ClaudeRunner } from './domain/ports';
import { registerSettingsIpc } from './ipc/settings';
import { execFileText } from './infra/github/exec';
import { PersistentSettingsStore } from './infra/settings/persistent-settings-store';
import { checkPrerequisites } from './infra/settings/prerequisites';
import { claudeExecutablePath, bundledAgentsDir } from './paths';
import { FsAgentCatalog } from './infra/agents/fs-agent-catalog';
import { join } from 'node:path';
import { IPC } from '@shared/ipc';
import { HeuristicPrioritizer } from './domain/heuristic';
import { IntakeService } from './domain/intake-service';
import { broadcast } from './ipc/broadcast';
import { registerIntakeIpc } from './ipc/intake';
import { ClaudeAlertSource } from './infra/claude/claude-alert-source';
import { ClaudeJiraSource } from './infra/claude/claude-jira-source';
import { ClaudePrioritizer } from './infra/claude/claude-prioritizer';
import { ClaudeSlackSource } from './infra/claude/claude-slack-source';
import { claudeOff, SdkClaudeRunner } from './infra/claude/sdk-claude-runner';
import { GhPullRequestActions } from './infra/github/gh-pull-request-actions';
import { GhSource } from './infra/github/gh-source';
import { openDatabase } from './infra/sqlite/database';
import { SqliteFeedbackStore } from './infra/sqlite/sqlite-feedback-store';
import { SqliteIntakeRepository } from './infra/sqlite/sqlite-intake-repository';
import { SqliteItemStateStore } from './infra/sqlite/sqlite-item-state-store';
import { registerFeedbackIpc } from './ipc/feedback';
import { registerItemStateIpc } from './ipc/itemState';
import { registerPullRequestsIpc } from './ipc/pullRequests';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { TerminalId } from '@shared/domain';
import { watchSessionAlerts } from './infra/alerts/session-alerts';
import { ItemLauncher } from './infra/handoff/item-launcher';
import { NodePtyHost } from './infra/pty/node-pty-host';
import { HookEventWatcher } from './infra/sessions/hooks';
import { isExecutable, ptyEnv, writeHookSettings } from './infra/sessions/host';
import { agentFrom, findOnPath } from './infra/sessions/launch';
import { PastSessionsStore } from './infra/sessions/past-sessions';
import { SessionManager } from './infra/sessions/session-manager';
import { WorkspaceFolders } from './infra/workspace/workspace-folders';
import { focusSession, registerTerminalsIpc } from './ipc/terminals';
import { desktop } from './platform/desktop';
import { TerminalWindow } from './terminal-window';
import { createAppWindow } from './windows';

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
  const agentCatalog: AgentCatalog = new FsAgentCatalog(bundledAgentsDir());

  // ======================================================================== intake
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
              `[claude] ${u.model}: ${u.durationMs} ms, $${u.costUsd.toFixed(2)} at API prices, ${u.turns} turns, denied: ${u.deniedTools.join(', ') || 'none'}`,
            ),
        });
  const claude = { runner, catalog: agentCatalog, settings, clock };
  const intake = new IntakeService({
    sources: [
      { source: new GhSource({ ignoredReviewers: () => settings.get().ignoredReviewers }), cost: 'free' },
      { source: new ClaudeJiraSource(claude), cost: 'claude' },
      { source: new ClaudeSlackSource(claude), cost: 'claude' },
      { source: new ClaudeAlertSource(claude), cost: 'claude' },
    ],
    prioritizer: new ClaudePrioritizer(claude),
    fallback: new HeuristicPrioritizer(clock),
    repository: new SqliteIntakeRepository(db),
    feedbackStore: new SqliteFeedbackStore(db),
    itemStateStore: new SqliteItemStateStore(db),
    clock,
    publish: (snapshot) => broadcast(IPC.intake.snapshot, snapshot),
    autoRefresh: settings.get().autoRefresh,
  });
  // GitHub PRs are mapped with the ignored reviewers, so a change to them re-reads GitHub at once (free: gh only).
  let ignoredReviewers = settings.get().ignoredReviewers.join(',');
  disposers.push(
    settingsStore.onChanged((next) => {
      intake.settingsChanged(next.autoRefresh);
      if (next.ignoredReviewers.join(',') === ignoredReviewers) return;
      ignoredReviewers = next.ignoredReviewers.join(',');
      intake
        .refresh('free')
        .catch((error: unknown) => console.error('[intake] refresh for ignored reviewers failed', error));
    }),
  );
  disposers.push(() => intake.dispose());
  intake.start();
  const itemLookup: ItemLookup = intake;
  registerIntakeIpc({ intake });

  // ======================================================================== feedback
  registerFeedbackIpc({ intake });

  // ======================================================================== itemState
  registerItemStateIpc({ intake });

  // ======================================================================== pullRequests
  registerPullRequestsIpc({
    items: itemLookup,
    actions: new GhPullRequestActions(),
    changed: () => {
      intake
        .refresh('free')
        .catch((error: unknown) => console.error('[intake] refresh after a PR action failed', error));
    },
  });

  // ======================================================================== terminals
  const userData = app.getPath('userData');
  const eventsDir = join(userData, 'sessions');
  const hookSettingsFile = join(userData, 'hooks', 'settings.json');
  writeHookSettings(hookSettingsFile);
  const { notify, setBadgeCount, pickFolder } = desktop;
  const sessions = new SessionManager({
    pty: new NodePtyHost(),
    launch: {
      platform: process.platform,
      env: ptyEnv(process.env),
      claudeBinary: findOnPath('claude', process.env.PATH, process.platform, isExecutable) ?? claudeExecutablePath(),
      hookSettingsFile,
      eventsDir,
      agent: agentFrom(agentCatalog),
    },
    items: new ItemLauncher({
      items: itemLookup,
      folders: new WorkspaceFolders({ settings, pickFolder, exists: existsSync }),
      briefsDir: join(userData, 'briefs'),
    }),
    past: new PastSessionsStore(join(eventsDir, 'past.json')),
    forgetEvents: (id) => hookEvents.forget(id),
    exists: existsSync,
    newId: () => randomUUID() as TerminalId,
    now: () => new Date(),
  });
  const hookEvents = new HookEventWatcher(eventsDir, (id, event) => sessions.applyHookEvent(id, event));
  hookEvents.start();
  const terminalWindow = new TerminalWindow({
    create: () => createAppWindow('terminal'),
    show: desktop.showWindow,
    sessions,
    publish: (state) => broadcast(IPC.terminals.window, state),
  });
  const stopAlerts = watchSessionAlerts({
    sessions,
    settings,
    notify,
    setBadge: setBadgeCount,
    focus: (id) => void focusSession(terminalWindow, id),
  });
  registerTerminalsIpc({ sessions, window: terminalWindow });
  disposers.push(() => {
    stopAlerts();
    hookEvents.close();
    sessions.killAll();
  });

  return {
    dispose: () => {
      for (const dispose of disposers.reverse()) dispose();
    },
  };
}
