// The renderer's entire view of the main process, split by area (interface segregation).
// The preload exposes an object of type `SagelightApi` as `window.sagelight`.

import type {
  AgentFile,
  AppSettings,
  BumpDirection,
  FeedbackId,
  HandoffKind,
  InboxSnapshot,
  IsoDate,
  ItemId,
  MergeMethod,
  Prerequisite,
  PastSession,
  PriorityFeedback,
  SettingsPatch,
  TerminalEvent,
  TerminalId,
  TerminalProfile,
  TerminalSession,
} from './domain';

export type Unsubscribe = () => void;

export interface InboxApi {
  getSnapshot(): Promise<InboxSnapshot>;
  /** Starts a refresh if none is running; resolves when it finishes. Progress arrives via onSnapshot. */
  refresh(): Promise<void>;
  onSnapshot(listener: (snapshot: InboxSnapshot) => void): Unsubscribe;
  /** Opens the item's URL in the default browser. */
  openExternal(itemId: ItemId): Promise<void>;
}

export interface FeedbackApi {
  /** Records feedback and moves the item one place (or to the edge when `toEdge`) in the current snapshot. */
  bump(input: { itemId: ItemId; direction: BumpDirection; reason: string; toEdge: boolean }): Promise<void>;
  list(): Promise<readonly PriorityFeedback[]>;
  setActive(id: FeedbackId, active: boolean): Promise<void>;
  remove(id: FeedbackId): Promise<void>;
}

export interface ItemStateApi {
  park(itemId: ItemId, reason: string | null): Promise<void>;
  snooze(itemId: ItemId, until: IsoDate): Promise<void>;
  restore(itemId: ItemId): Promise<void>;
}

/**
 * Sagelight's writes to GitHub, each sent only after the owner confirms. Each rejects with gh's error; on success a
 * GitHub refresh runs, so the PR leaves the inbox.
 */
export interface PullRequestsApi {
  /** Merges a PR in the inbox with `gh pr merge`. */
  merge(input: { itemId: ItemId; method: MergeMethod }): Promise<void>;
  /** Closes one of the owner's own PRs without merging, with `gh pr close`. Refuses anyone else's PR. */
  close(input: { itemId: ItemId }): Promise<void>;
}

export interface TerminalsApi {
  spawn(input: { profile: TerminalProfile; cwd?: string; cols: number; rows: number }): Promise<TerminalSession>;
  /**
   * Starts an interactive Claude session on an item, with a brief written to a file (never passed as shell text).
   * cwd: workspace map, then `<projectsDir>/<repo>`, then a one-time folder picker. Null if the owner cancels.
   */
  openItemInClaude(input: { itemId: ItemId; cols: number; rows: number }): Promise<TerminalSession | null>;
  /** Gives an item to a Claude session that works on its own. review / fix-checks run in a fresh git worktree. */
  handoff(input: { itemId: ItemId; kind: HandoffKind; cols: number; rows: number }): Promise<TerminalSession | null>;
  resume(input: { claudeSessionId: string; cols: number; rows: number }): Promise<TerminalSession>;
  list(): Promise<readonly TerminalSession[]>;
  listPast(): Promise<readonly PastSession[]>;
  write(id: TerminalId, data: string): void;
  resize(id: TerminalId, cols: number, rows: number): void;
  kill(id: TerminalId): Promise<void>;
  onEvent(listener: (event: TerminalEvent) => void): Unsubscribe;
}

export interface AgentsApi {
  list(): Promise<readonly AgentFile[]>;
  /** Creates or overwrites `<agentsDir>/<fileName>`. Returns the parsed result. */
  save(input: { fileName: string; content: string }): Promise<AgentFile>;
  remove(fileName: string): Promise<void>;
  revealFolder(): Promise<void>;
  onChanged(listener: (agents: readonly AgentFile[]) => void): Unsubscribe;
}

export interface SettingsApi {
  get(): Promise<AppSettings>;
  update(patch: SettingsPatch): Promise<AppSettings>;
  /** Stores the key in the OS keychain (safeStorage); null clears it. */
  setApiKey(key: string | null): Promise<AppSettings>;
  checkPrerequisites(): Promise<readonly Prerequisite[]>;
  pickFolder(): Promise<string | null>;
}

export interface SagelightApi {
  inbox: InboxApi;
  feedback: FeedbackApi;
  itemState: ItemStateApi;
  pullRequests: PullRequestsApi;
  terminals: TerminalsApi;
  agents: AgentsApi;
  settings: SettingsApi;
}

/** Every IPC channel name lives here so main and preload cannot drift. */
export const IPC = {
  inbox: {
    getSnapshot: 'inbox:getSnapshot',
    refresh: 'inbox:refresh',
    snapshot: 'inbox:snapshot', // main -> renderer event
    openExternal: 'inbox:openExternal',
  },
  feedback: {
    bump: 'feedback:bump',
    list: 'feedback:list',
    setActive: 'feedback:setActive',
    remove: 'feedback:remove',
  },
  itemState: {
    park: 'itemState:park',
    snooze: 'itemState:snooze',
    restore: 'itemState:restore',
  },
  pullRequests: {
    merge: 'pullRequests:merge',
    close: 'pullRequests:close',
  },
  terminals: {
    spawn: 'terminals:spawn',
    openItemInClaude: 'terminals:openItemInClaude',
    handoff: 'terminals:handoff',
    resume: 'terminals:resume',
    list: 'terminals:list',
    listPast: 'terminals:listPast',
    write: 'terminals:write', // fire-and-forget
    resize: 'terminals:resize', // fire-and-forget
    kill: 'terminals:kill',
    event: 'terminals:event', // main -> renderer event
  },
  agents: {
    list: 'agents:list',
    save: 'agents:save',
    remove: 'agents:remove',
    revealFolder: 'agents:revealFolder',
    changed: 'agents:changed', // main -> renderer event
  },
  settings: {
    get: 'settings:get',
    update: 'settings:update',
    setApiKey: 'settings:setApiKey',
    checkPrerequisites: 'settings:checkPrerequisites',
    pickFolder: 'settings:pickFolder',
  },
} as const;
