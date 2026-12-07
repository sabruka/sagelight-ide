// The single composition root: the only module that names concrete infra classes.
//
// One block per area, each with a matching import group above. Edit only your area's block and
// import group. Blocks run top to bottom, so a block may use values built by the blocks above it.
// Push anything that must be released on quit (ptys, watchers, db handles) onto `disposers`.

// ---- settings
import type { AgentCatalog, ItemLookup, SettingsStore } from './domain/ports';
import { registerSettingsIpc } from './ipc/settings';
import { InMemorySettingsStore } from './infra/settings/in-memory-settings-store';

// ---- agents
import { app } from 'electron';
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
import { registerTerminalsIpc } from './ipc/terminals';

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
