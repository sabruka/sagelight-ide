// The renderer's entire view of the main process, split by area (interface segregation).
// The preload exposes an object of type `SagelightApi` as `window.sagelight`.

import type {
  SprintPerson,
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
  ClearResult,
  CloseWindowsResult,
  FinishedWindow,
  DockerReport,
  TempReport,
  WorktreeReport,
  WorkspaceSnapshot,
  Prerequisite,
  JiraConnection,
  TerminalApp,
  ResumeResult,
  OwnerSettingsPatch,
  PetUnlock,
  SourceId,
} from './domain';
import type {
  EpicMatch,
  PlanCreateInput,
  PlanDiscovery,
  PlanEdit,
  PlanProjectSummary,
  PlanProjectView,
  PlanRefresh,
} from './planning';
import type { FlowStep, MoveTarget } from './statuses';

export type Unsubscribe = () => void;

export interface IntakeApi {
  getSnapshot(): Promise<IntakeSnapshot>;
  /** Starts a refresh if none is running; resolves when it finishes. Progress arrives via onSnapshot. */
  refresh(): Promise<void>;
  /** Refreshes one source on its own, without re-ranking; resolves when it finishes. */
  refreshSource(sourceId: SourceId): Promise<void>;
  /**
   * Reads one item again through its source and merges it alone, without re-ranking; it leaves Intake when it no longer
   * needs the owner. Rejects with the source's error.
   */
  refreshItem(itemId: ItemId): Promise<void>;
  onSnapshot(listener: (snapshot: IntakeSnapshot) => void): Unsubscribe;
  /** Opens the item's URL in the default browser. */
  openExternal(itemId: ItemId): Promise<void>;
  /** Opens the Slack message that last asked for this PR's review. Rejects when there is none. */
  openReviewRequest(itemId: ItemId): Promise<void>;
  /** Forgets an item the owner added: its row goes unless a source still returns it. */
  removeAdded(itemId: ItemId): Promise<void>;
  /** Pins the row to Pinned, or unpins it, whatever Intake would do on its own. */
  setPinned(input: { itemId: ItemId; pinned: boolean }): Promise<void>;
  /**
   * "Add a Ticket/PR": reads a GitHub PR link (through `gh`) or a Jira key or link (through the Jira API), never Claude,
   * then adds the row and pins it. Rejects with why: not a PR or ticket, merged or closed, not found, no Jira API.
   */
  addReference(input: { reference: string }): Promise<AddedReference>;
}

/** The row "Add a Ticket/PR" added and pinned. */
export interface AddedReference {
  itemId: ItemId;
  title: string;
  /** True when the owner had added it already. */
  already: boolean;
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
   * Marks the owner's own draft ready with `gh pr ready`, then copies a review request for it to the clipboard. Rejects
   * when the mark fails.
   */
  markReady(input: { itemId: ItemId }): Promise<ReviewRequestCopied>;
  /** Copy Review Request Message: copies a review request for any PR to the clipboard, to paste in Slack. */
  copyReviewRequest(input: { itemId: ItemId }): Promise<ReviewRequestCopied>;
}

/** A review request is on the clipboard: the PR title linked to the PR. */
export interface ReviewRequestCopied {
  /** The Primary PR request channel to paste it in; '' when none is set. */
  channel: string;
}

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
  plan(input: { itemId: ItemId; purpose: LaunchPurpose; app?: TerminalApp }): Promise<LaunchPlan>;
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
  /**
   * Review Comments on the owner's PR (`itemId`) into a Claude session already open (`session`): the one on the ticket
   * the PR nests under, or the PR's own Review Comments session. Sends it the PR's Review Comments prompt as a new
   * message and switches to it. Null when the session has closed,
   * or its worker app can't take a message into a running session (iTerm, Herdr): `plan` a new session for the PR
   * instead. Rejects while the session's Claude is mid-turn.
   */
  sendReviewComments(input: {
    itemId: ItemId;
    session: { itemId: ItemId; purpose: LaunchPurpose };
  }): Promise<ResumeResult | null>;
}

export interface SettingsApi {
  get(): Promise<AppSettings>;
  update(patch: OwnerSettingsPatch): Promise<AppSettings>;
  /**
   * Unlocks the pet a key is for and picks it. Main checks the key, ignoring case and surrounding spaces; a key that
   * unlocks nothing changes nothing.
   */
  unlockPet(key: string): Promise<PetUnlock>;
  /** Stores the key in the OS keychain (safeStorage); null clears it. */
  setApiKey(key: string | null): Promise<AppSettings>;
  /** Stores the Jira API token in the OS keychain (safeStorage); null clears it. */
  setJiraToken(token: string | null): Promise<AppSettings>;
  /** Asks Jira who the saved site, email and token are; never rejects, and never carries the token. */
  testJira(): Promise<JiraConnection>;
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
  tickets: TicketsApi;
  maintenance: MaintenanceApi;
  workspace: WorkspaceApi;
  planning: PlanningApi;
}

/**
 * Planning: one project per feature, a JSON file each in the planning folder, its flow a DAG of nodes whose states come
 * from the PRD, the RFC, the design links and the epic, or from the owner's hand. Each rejects with words for the owner.
 */
export interface PlanningApi {
  /** Every project in the planning folder, by title. */
  list(): Promise<PlanProjectSummary[]>;
  /** The folder the projects live in, `~` expanded. */
  folder(): Promise<string>;
  /** One project as last saved; reads nothing. */
  open(id: string): Promise<PlanProjectView>;
  /** Reads the project's PRD, RFC and epic again (`free`: not the PRD once read), and works its states out. */
  refresh(id: string, kind?: PlanRefresh): Promise<PlanProjectView>;
  /**
   * Starting a project from one link (an epic key or link, a PRD, an RFC or a design link): the epic it is or its PRD
   * links, else epics found by the title, a new epic to offer, and the links the documents point at.
   */
  discover(input: { link: string; title: string }): Promise<PlanDiscovery>;
  searchEpics(input: { text: string }): Promise<EpicMatch[]>;
  /** Creates an epic in Jira, after the owner confirms its name and project. */
  createEpic(input: { summary: string; projectKey: string }): Promise<EpicMatch>;
  create(input: PlanCreateInput): Promise<PlanProjectView>;
  /** Deletes the project's file. */
  remove(id: string): Promise<void>;
  /** One change to the project: a node's state, the flow, its links, its title or its epic. */
  edit(input: { id: string; edit: PlanEdit }): Promise<PlanProjectView>;
}

/**
 * The native Workspace: one Space per Start, Claude first, plus shells the owner opens beside it. Terminals live in
 * main as long as the app; the renderer draws them.
 */
export interface WorkspaceApi {
  snapshot(): Promise<WorkspaceSnapshot>;
  /** What the terminal printed so far, to redraw it. */
  attach(terminalId: string): Promise<string>;
  /** Opens the owner's shell in the Space's folder. Resolves with the new terminal's id. */
  addShell(spaceId: string): Promise<string>;
  /** Reopens the Space's Claude on its conversation with `claude --resume`. */
  resume(spaceId: string): Promise<void>;
  closeTab(terminalId: string): Promise<void>;
  /** Ends the Space's terminals and forgets it. */
  closeSpace(spaceId: string): Promise<void>;
  /** Keystrokes for a terminal. */
  write(terminalId: string, data: string): void;
  resize(terminalId: string, cols: number, rows: number): void;
  onChanged(listener: (snapshot: WorkspaceSnapshot) => void): Unsubscribe;
  onData(listener: (chunk: { terminalId: string; data: string }) => void): Unsubscribe;
  /** Start opened a Space: the app shows it. */
  onReveal(listener: (spaceId: string) => void): Unsubscribe;
}

/** Workspace Maintenance: Claude's leftovers on disk, and clearing them. Each list is read afresh. */
export interface MaintenanceApi {
  /** Claude's git worktrees in the owner's repos (Settings → Start → repo folders), with sizes. */
  worktrees(): Promise<WorktreeReport>;
  /** Removes those unused for that many days, with `git worktree remove` (never forced). */
  clearWorktrees(input: { olderThanDays: number }): Promise<ClearResult>;
  /** Session folders and files in Claude's temp folder. */
  tempFiles(): Promise<TempReport>;
  /** Deletes the ones unused for that many days. */
  clearTempFiles(input: { olderThanDays: number }): Promise<ClearResult>;
  /** `docker system df`, or why Docker can't answer. */
  docker(): Promise<DockerReport>;
  /** `docker image prune --all --force`. Resolves with the space Docker says it freed. */
  pruneDockerImages(): Promise<{ reclaimed: string }>;
  /** Tabs and Spaces still open on a work item that is finished. */
  finishedWindows(): Promise<FinishedWindow[]>;
  /** Closes those named, by `FinishedWindow.id`. Main lists afresh and closes only ids that are still finished. */
  closeWindows(input: { ids: readonly string[] }): Promise<CloseWindowsResult>;
}

/** Sagelight's writes to Jira, each sent only after the owner confirms. Each rejects with Jira's error. */
export interface TicketsApi {
  /**
   * Posts `comment` on a Jira ticket in Intake, then moves it to Won't Do, through Claude and the owner's Atlassian
   * connector. The ticket leaves Intake.
   */
  closeWontDo(input: { itemId: ItemId; comment: string }): Promise<void>;
  /**
   * Moves a Jira ticket in Intake one step, In Progress to In Review or In Review to In QA, through the Jira API or
   * Claude, then re-reads Jira. Moving to In QA may also assign it to someone on its last sprint board read, or to
   * nobody (`null`, Unassigned); without `assignee` the assignee stays.
   */
  moveTicket(input: { itemId: ItemId; to: MoveTarget; assignee?: { accountId: string } | null }): Promise<void>;
  /**
   * Moves a Jira ticket in Intake one step along Backlog → Selected for Development → In Development → In Review → In
   * QA → Done, forward or back, through the Jira API only, then re-reads Jira. Rejects without the API set up.
   */
  stepTicket(input: { itemId: ItemId; to: FlowStep }): Promise<void>;
  /**
   * Assigns a Jira ticket in Intake to someone on its last sprint board read, or to nobody (`null`, Unassigned),
   * through the Jira API or Claude, then re-reads Jira.
   */
  assignTicket(input: { itemId: ItemId; assignee: { accountId: string } | null }): Promise<void>;
  /**
   * Everyone assigned an issue on the sprint board of a Jira ticket, in any status, read through the Jira API or
   * Claude: who Move to In QA and Assign, and Assign To…, may hand it to. Sorted by name.
   */
  sprintPeople(input: { itemId: ItemId }): Promise<SprintPerson[]>;
}

/** Every IPC channel name lives here so main and preload cannot drift. */
export const IPC = {
  intake: {
    getSnapshot: 'intake:getSnapshot',
    refresh: 'intake:refresh',
    refreshSource: 'intake:refreshSource',
    refreshItem: 'intake:refreshItem',
    snapshot: 'intake:snapshot', // main -> renderer event
    openExternal: 'intake:openExternal',
    openReviewRequest: 'intake:openReviewRequest',
    removeAdded: 'intake:removeAdded',
    addReference: 'intake:addReference',
    setPinned: 'intake:setPinned',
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
    copyReviewRequest: 'pullRequests:copyReviewRequest',
  },
  launches: {
    plan: 'launches:plan',
    launch: 'launches:launch',
    launchElsewhere: 'launches:launchElsewhere',
    createProject: 'launches:createProject',
    discard: 'launches:discard',
    sessions: 'launches:sessions',
    resume: 'launches:resume',
    sendReviewComments: 'launches:sendReviewComments',
  },
  settings: {
    get: 'settings:get',
    update: 'settings:update',
    setApiKey: 'settings:setApiKey',
    setJiraToken: 'settings:setJiraToken',
    testJira: 'settings:testJira',
    checkPrerequisites: 'settings:checkPrerequisites',
    pickFolder: 'settings:pickFolder',
    unlockPet: 'settings:unlockPet',
  },
  tickets: {
    closeWontDo: 'tickets:closeWontDo',
    moveTicket: 'tickets:moveTicket',
    stepTicket: 'tickets:stepTicket',
    assignTicket: 'tickets:assignTicket',
    sprintPeople: 'tickets:sprintPeople',
  },
  maintenance: {
    worktrees: 'maintenance:worktrees',
    clearWorktrees: 'maintenance:clearWorktrees',
    tempFiles: 'maintenance:tempFiles',
    clearTempFiles: 'maintenance:clearTempFiles',
    docker: 'maintenance:docker',
    pruneDockerImages: 'maintenance:pruneDockerImages',
    finishedWindows: 'maintenance:finishedWindows',
    closeWindows: 'maintenance:closeWindows',
  },
  workspace: {
    snapshot: 'workspace:snapshot',
    attach: 'workspace:attach',
    addShell: 'workspace:addShell',
    resume: 'workspace:resume',
    closeTab: 'workspace:closeTab',
    closeSpace: 'workspace:closeSpace',
    write: 'workspace:write',
    resize: 'workspace:resize',
    changed: 'workspace:changed', // main -> renderer event
    data: 'workspace:data', // main -> renderer event
    reveal: 'workspace:reveal', // main -> renderer event
  },
  planning: {
    list: 'planning:list',
    folder: 'planning:folder',
    open: 'planning:open',
    refresh: 'planning:refresh',
    discover: 'planning:discover',
    searchEpics: 'planning:searchEpics',
    createEpic: 'planning:createEpic',
    create: 'planning:create',
    remove: 'planning:remove',
    edit: 'planning:edit',
  },
} as const;
