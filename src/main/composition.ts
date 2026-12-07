// The single composition root: the only module that names concrete infra classes.
//
// One block per area, each with a matching import group above. Edit only your area's block and
// import group. Blocks run top to bottom, so a block may use values built by the blocks above it.
// Push anything that must be released on quit (ptys, watchers, db handles) onto `disposers`.

// ---- settings
import { registerSettingsIpc } from './ipc/settings';

// ---- agents
import { registerAgentsIpc } from './ipc/agents';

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
  registerSettingsIpc({});

  // ======================================================================== agents
  registerAgentsIpc({});

  // ======================================================================== inbox
  registerInboxIpc({});

  // ======================================================================== feedback
  registerFeedbackIpc({});

  // ======================================================================== itemState
  registerItemStateIpc({});

  // ======================================================================== terminals
  registerTerminalsIpc({});

  return {
    dispose: () => {
      for (const dispose of disposers.reverse()) dispose();
    },
  };
}
