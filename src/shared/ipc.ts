// The renderer's entire view of the main process, split by area (interface segregation).
// The preload exposes an object of type `SagelightApi` as `window.sagelight`.

import type {
  AppSettings,
  BumpDirection,
  IntakeSnapshot,
  IsoDate,
  ItemId,
  LaunchPlan,
  LaunchPurpose,
  LaunchResult,
  LaunchToken,
  MergeMethod,
  OpenSessions,
  Prerequisite,
  ResumeResult,
  SettingsPatch,
} from './domain';

export type Unsubscribe = () => void;

export interface IntakeApi {
  getSnapshot(): Promise<IntakeSnapshot>;
  /** Starts a refresh if none is running; resolves when it finishes. Progress arrives via onSnapshot. */
  refresh(): Promise<void>;
  onSnapshot(listener: (snapshot: IntakeSnapshot) => void): Unsubscribe;
  /** Opens the item's URL in the default browser. */
  openExternal(itemId: ItemId): Promise<void>;
  /** Forgets an item the owner added: its row goes unless a source still returns it. */
  removeAdded(itemId: ItemId): Promise<void>;
}

export interface AssistantAnswer {
  answer: string;
  /** Items added to Intake that were not there already. */
  added: number;
  /** Items Claude named that failed the id rules, so were not added. */
  dropped: number;
}

/** The prompt bar: one read-only Claude run per question, one at a time. */
export interface AssistantApi {
  /** Rejects "Claude is still answering." while one runs, and "Claude is off." when it is. Prompt: 1–2000 characters. */
  ask(input: { prompt: string }): Promise<AssistantAnswer>;
  /** Aborts the running question; it rejects and adds nothing. */
  stop(): Promise<void>;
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
  /**
   * Closes one of the owner's own PRs without merging, with `gh pr close`, posting `comment` on it when given. Refuses
   * anyone else's PR.
   */
  close(input: { itemId: ItemId; comment?: string }): Promise<void>;
  /**
   * Marks the owner's own draft ready with `gh pr ready`, then drafts a post of it in the Primary PR request channel, for
   * the owner to send from Slack. Rejects when the mark fails; a failed draft resolves with `posted: 'failed'`, since
   * the PR is ready either way.
   */
  markReady(input: { itemId: ItemId }): Promise<MarkReadyResult>;
  /** Drafts a review request for any PR in the Primary PR request channel: Request Review, and Retry draft. */
  announce(input: { itemId: ItemId }): Promise<void>;
}

/** What Mark Ready for Review did after `gh pr ready` succeeded. */
export type MarkReadyResult =
  /** No Primary PR request channel set. */
  { posted: 'none' } | { posted: 'yes'; channel: string } | { posted: 'failed'; channel: string; message: string };

/**
 * Opens Claude Code on an Intake item in the owner's worker app (Settings: iTerm or Herdr). Two steps, so the owner
 * confirms the folder first: `plan` finds the repo, then `launch` or `launchElsewhere` opens it. `sessions` and
 * `resume` find and show a session already open there.
 */
export interface LaunchesApi {
  /**
   * Finds the folder for Start (`pick-up`: Jira and Slack) or QA (Jira), asking Claude which repo fits, and prepares
   * the prompt. Opens nothing.
   */
  plan(input: { itemId: ItemId; purpose: LaunchPurpose }): Promise<LaunchPlan>;
  /** Opens Claude in the plan's folder. Rejects when the plan has no folder or the terminal app fails. */
  launch(token: LaunchToken): Promise<LaunchResult>;
  /** Asks for a folder, remembers it for the item's project or repo, and opens Claude there. Null if cancelled. */
  launchElsewhere(token: LaunchToken): Promise<LaunchResult | null>;
  /** Forgets a plan the owner turned down. */
  /**
   * For a plan whose item needs several repos and no project folder links them: makes `name` under the multi-repo
   * folder, links each repo's clone in it, and opens Claude there. Rejects, making nothing, when a repo has no clone.
   */
  createProject(input: { token: LaunchToken; name: string }): Promise<LaunchResult>;
  discard(token: LaunchToken): Promise<void>;
  /** The Claude sessions Sagelight started that are still open in the worker app. Empty when it can't tell. */
  sessions(): Promise<OpenSessions>;
  /** Brings the worker app to the front on the item's open session. Rejects when that session has closed. */
  resume(input: { itemId: ItemId; purpose: LaunchPurpose }): Promise<ResumeResult>;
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
  assistant: AssistantApi;
  feedback: FeedbackApi;
  itemState: ItemStateApi;
  pullRequests: PullRequestsApi;
  launches: LaunchesApi;
  settings: SettingsApi;
}

/** Every IPC channel name lives here so main and preload cannot drift. */
export const IPC = {
  intake: {
    getSnapshot: 'intake:getSnapshot',
    refresh: 'intake:refresh',
    snapshot: 'intake:snapshot', // main -> renderer event
    openExternal: 'intake:openExternal',
    removeAdded: 'intake:removeAdded',
  },
  feedback: {
    bump: 'feedback:bump',
  },
  assistant: {
    ask: 'assistant:ask',
    stop: 'assistant:stop',
  },
  itemState: {
    park: 'itemState:park',
    snooze: 'itemState:snooze',
    restore: 'itemState:restore',
  },
  pullRequests: {
    merge: 'pullRequests:merge',
    close: 'pullRequests:close',
    markReady: 'pullRequests:markReady',
    announce: 'pullRequests:announce',
  },
  launches: {
    plan: 'launches:plan',
    launch: 'launches:launch',
    launchElsewhere: 'launches:launchElsewhere',
    createProject: 'launches:createProject',
    discard: 'launches:discard',
    sessions: 'launches:sessions',
    resume: 'launches:resume',
  },
  settings: {
    get: 'settings:get',
    update: 'settings:update',
    setApiKey: 'settings:setApiKey',
    checkPrerequisites: 'settings:checkPrerequisites',
    pickFolder: 'settings:pickFolder',
  },
} as const;
