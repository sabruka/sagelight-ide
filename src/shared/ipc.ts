// The renderer's entire view of the main process, split by area (interface segregation).
// The preload exposes an object of type `SagelightApi` as `window.sagelight`.

import type {
  AppSettings,
  BumpDirection,
  HandoffKind,
  IntakeSnapshot,
  IsoDate,
  ItemId,
  MergeMethod,
  Prerequisite,
  SettingsPatch,
  TerminalEvent,
  TerminalId,
  TerminalProfile,
  TerminalSession,
  TerminalWindowState,
} from './domain';

export type Unsubscribe = () => void;

export interface IntakeApi {
  getSnapshot(): Promise<IntakeSnapshot>;
  /** Starts a refresh if none is running; resolves when it finishes. Progress arrives via onSnapshot. */
  refresh(): Promise<void>;
  onSnapshot(listener: (snapshot: IntakeSnapshot) => void): Unsubscribe;
  /** Opens the item's URL in the default browser. */
  openExternal(itemId: ItemId): Promise<void>;
}

export interface FeedbackApi {
  /** Records feedback and moves the item one place (or to the edge when `toEdge`) in the current snapshot. */
  bump(input: { itemId: ItemId; direction: BumpDirection; reason: string; toEdge: boolean }): Promise<void>;
}

export interface ItemStateApi {
  park(itemId: ItemId, reason: string | null): Promise<void>;
  snooze(itemId: ItemId, until: IsoDate): Promise<void>;
  restore(itemId: ItemId): Promise<void>;
}

/**
 * Sagelight's writes to GitHub, each sent only after the owner confirms. Each rejects with gh's error; on success a
 * GitHub refresh runs, so the PR leaves Intake.
 */
export interface PullRequestsApi {
  /** Merges a PR in Intake with `gh pr merge`. */
  merge(input: { itemId: ItemId; method: MergeMethod }): Promise<void>;
  /** Closes one of the owner's own PRs without merging, with `gh pr close`. Refuses anyone else's PR. */
  close(input: { itemId: ItemId }): Promise<void>;
}

export interface TerminalsApi {
  spawn(input: { profile: TerminalProfile; cwd?: string; cols: number; rows: number }): Promise<TerminalSession>;
  /**
   * Starts a Claude session that runs the owner's pick-up skill on a Jira ticket, the key passed as one argv element,
   * and shows it in the terminal window. cwd: workspace map, then `<projectsDir>/<project key>`, then a one-time folder
   * picker. Null if the owner cancels.
   */
  pickUp(input: { itemId: ItemId; cols: number; rows: number }): Promise<TerminalSession | null>;
  /** Gives an item to a Claude session that works on its own, in the terminal window. Null if the owner cancels. */
  handoff(input: { itemId: ItemId; kind: HandoffKind; cols: number; rows: number }): Promise<TerminalSession | null>;
  list(): Promise<readonly TerminalSession[]>;
  write(id: TerminalId, data: string): void;
  resize(id: TerminalId, cols: number, rows: number): void;
  kill(id: TerminalId): Promise<void>;
  onEvent(listener: (event: TerminalEvent) => void): Unsubscribe;
  /** Shows the terminal window, creating it if needed. */
  showWindow(): Promise<void>;
  windowState(): Promise<TerminalWindowState>;
  onWindowState(listener: (state: TerminalWindowState) => void): Unsubscribe;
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
  intake: IntakeApi;
  feedback: FeedbackApi;
  itemState: ItemStateApi;
  pullRequests: PullRequestsApi;
  terminals: TerminalsApi;
  settings: SettingsApi;
}

/** Every IPC channel name lives here so main and preload cannot drift. */
export const IPC = {
  intake: {
    getSnapshot: 'intake:getSnapshot',
    refresh: 'intake:refresh',
    snapshot: 'intake:snapshot', // main -> renderer event
    openExternal: 'intake:openExternal',
  },
  feedback: {
    bump: 'feedback:bump',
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
    pickUp: 'terminals:pickUp',
    handoff: 'terminals:handoff',
    list: 'terminals:list',
    write: 'terminals:write', // fire-and-forget
    resize: 'terminals:resize', // fire-and-forget
    kill: 'terminals:kill',
    event: 'terminals:event', // main -> renderer event
    showWindow: 'terminals:showWindow',
    windowState: 'terminals:windowState',
    window: 'terminals:window', // main -> renderer event
  },
  settings: {
    get: 'settings:get',
    update: 'settings:update',
    setApiKey: 'settings:setApiKey',
    checkPrerequisites: 'settings:checkPrerequisites',
    pickFolder: 'settings:pickFolder',
  },
} as const;
