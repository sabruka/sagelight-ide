// The single composition root: the only module that names concrete infra classes.
//
// One block per area, each with a matching import group above. Edit only your area's block and
// import group. Blocks run top to bottom, so a block may use values built by the blocks above it.
// Push anything that must be released on quit (ptys, watchers, db handles) onto `disposers`.

// ---- settings
import type { AgentCatalog, ItemLookup, SettingsStore } from './domain/ports';
import { registerSettingsIpc } from './ipc/settings';
import { InMemorySettingsStore } from './infra/settings/in-memory-settings-store';

// ---- shared externals (one import per module; areas below must not re-import these)
import { app } from 'electron';

// ---- agents
import { registerAgentsIpc } from './ipc/agents';
import { FsAgentCatalog } from './infra/agents/fs-agent-catalog';
import { bundledAgentsDir } from './paths';

// ---- inbox
import { registerInboxIpc } from './ipc/inbox';

// ---- feedback
import { registerFeedbackIpc } from './ipc/feedback';

// ---- itemState
import { registerItemStateIpc } from './ipc/itemState';

// ---- terminals
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { TerminalId } from '@shared/domain';
import { watchSessionAlerts } from './infra/alerts/session-alerts';
import { ItemLauncher } from './infra/handoff/item-launcher';
import { GitWorktrees } from './infra/handoff/worktrees';
import { NodePtyHost } from './infra/pty/node-pty-host';
import { HookEventWatcher } from './infra/sessions/hooks';
import { isExecutable, ptyEnv, writeHookSettings } from './infra/sessions/host';
import { agentFrom, findOnPath } from './infra/sessions/launch';
import { PastSessionsStore } from './infra/sessions/past-sessions';
import { SessionManager } from './infra/sessions/session-manager';
import { WorkspaceFolders } from './infra/workspace/workspace-folders';
import { focusSession, registerTerminalsIpc } from './ipc/terminals';
import { claudeExecutablePath } from './paths';
import { desktop } from './platform/desktop';

export interface Composition {
  /** Releases everything the areas hold. Called once, on quit. */
  dispose(): void;
}

export function compose(): Composition {
  const disposers: Array<() => void> = [];

  // ======================================================================== settings
  const settings: SettingsStore = new InMemorySettingsStore(); // placeholder: replaced by the persistent store
  registerSettingsIpc({});

  // ======================================================================== agents
  const agentFiles = new FsAgentCatalog({
    settings,
    userDataDir: app.getPath('userData'),
    bundledDir: bundledAgentsDir(),
  });
  const agentCatalog: AgentCatalog = agentFiles;
  disposers.push(registerAgentsIpc({ catalog: agentFiles, store: agentFiles }));
  disposers.push(() => void agentFiles.close());

  // ======================================================================== inbox
  const itemLookup: ItemLookup = { get: () => null }; // placeholder: replaced by the inbox service
  registerInboxIpc({});

  // ======================================================================== feedback
  registerFeedbackIpc({});

  // ======================================================================== itemState
  registerItemStateIpc({});

  // ======================================================================== terminals
  const userData = app.getPath('userData');
  const eventsDir = join(userData, 'sessions');
  const hookSettingsFile = join(userData, 'hooks', 'settings.json');
  writeHookSettings(hookSettingsFile);
  const worktrees = new GitWorktrees();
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
      worktrees,
      briefsDir: join(userData, 'briefs'),
      worktreesDir: join(userData, 'worktrees'),
    }),
    past: new PastSessionsStore(join(eventsDir, 'past.json')),
    worktrees,
    forgetEvents: (id) => hookEvents.forget(id),
    exists: existsSync,
    newId: () => randomUUID() as TerminalId,
    now: () => new Date(),
  });
  const hookEvents = new HookEventWatcher(eventsDir, (id, event) => sessions.applyHookEvent(id, event));
  hookEvents.start();
  const stopAlerts = watchSessionAlerts({ sessions, settings, notify, setBadge: setBadgeCount, focus: focusSession });
  registerTerminalsIpc({ sessions });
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
