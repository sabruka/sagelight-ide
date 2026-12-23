// The single composition root: the only module that names concrete infra classes.
//
// One block per area in compose(). Blocks run top to bottom, so a block may use values built by the blocks above it.
// Push anything that must be released on quit (timers, db handles) onto `disposers`.

import Store from 'electron-store';
import { safeStorage, app, clipboard, ClipboardItem } from 'electron';
import type { AgentCatalog, Clipboard, ItemLookup, SettingsStore, ClaudeRunner } from './domain/ports';
import { ApiTicketActions } from './infra/jira/api-ticket-actions';
import { JiraApi } from './infra/jira/jira-api';
import { JiraApiReader } from './infra/jira/jira-api-reader';
import { JiraFallbacks } from './infra/jira/jira-fallbacks';
import { JiraRows } from './infra/jira/jira-rows';
import { registerSettingsIpc } from './ipc/settings';
import { petKeysWith } from './domain/pet-keys';
import { execFileText } from './infra/github/exec';
import { PersistentSettingsStore } from './infra/settings/persistent-settings-store';
import { checkPrerequisites } from './infra/settings/prerequisites';
import { claudeExecutablePath, bundledAgentsDir, claudeTempFolder } from './paths';
import { FsAgentCatalog } from './infra/agents/fs-agent-catalog';
import { join } from 'node:path';
import { IPC } from '@shared/ipc';
import { HeuristicPrioritizer } from './domain/heuristic';
import { IntakeService, intervalTimers } from './domain/intake-service';
import { broadcast } from './ipc/broadcast';
import { registerIntakeIpc } from './ipc/intake';
import { ClaudeAlertSource } from './infra/claude/claude-alert-source';
import { ClaudeJiraSource } from './infra/claude/claude-jira-source';
import { ClaudePrioritizer } from './infra/claude/claude-prioritizer';
import { ClaudeSlackSource } from './infra/claude/claude-slack-source';
import { ClaudeReviewRequestScan } from './infra/claude/claude-review-requests';
import { reviewRequestLink, withReviewRequests } from './domain/review-requests';
import { ReferenceAdder } from './domain/reference-adder';
import { chimeFor } from './domain/chime';
import { ReviewRequestWatcher } from './domain/review-request-watcher';
import { SqliteReviewRequestLog } from './infra/sqlite/sqlite-review-request-log';
import { SqlitePinStore } from './infra/sqlite/sqlite-pin-store';
import { withPins } from './domain/pins';
import { underwayTickets, withWorkedOn } from './domain/worked-on';
import { withIdeStatuses } from './domain/ide-status';
import { SqliteWorkedOnStore } from './infra/sqlite/sqlite-worked-on-store';
import { claudeOff, SdkClaudeRunner } from './infra/claude/sdk-claude-runner';
import { GhPullRequestActions } from './infra/github/gh-pull-request-actions';
import { GhSource } from './infra/github/gh-source';
import { GhReviewLookup } from './infra/github/gh-review-lookup';
import { openDatabase } from './infra/sqlite/database';
import { SqliteFeedbackStore } from './infra/sqlite/sqlite-feedback-store';
import { SqliteIntakeRepository } from './infra/sqlite/sqlite-intake-repository';
import { SqliteAddedItemStore } from './infra/sqlite/sqlite-added-item-store';
import { SqliteItemStateStore } from './infra/sqlite/sqlite-item-state-store';
import { registerFeedbackIpc } from './ipc/feedback';
import { registerItemStateIpc } from './ipc/itemState';
import { registerPullRequestsIpc } from './ipc/pullRequests';
import { registerTicketsIpc } from './ipc/tickets';
import { registerMaintenanceIpc } from './ipc/maintenance';
import { DockerJanitor } from './infra/maintenance/docker';
import { TempJanitor } from './infra/maintenance/temp-files';
import { nodeWorktreeFs, WorktreeJanitor } from './infra/maintenance/worktrees';
import { FinishedWindows } from './infra/maintenance/finished-windows';
import { RecordingTicketActions } from './infra/jira/recording-ticket-actions';
import { ClaudeTicketCloser } from './infra/claude/claude-ticket-closer';
import { ClaudeTicketMover } from './infra/claude/claude-ticket-mover';
import { ClaudeTicketAssigner } from './infra/claude/claude-ticket-assigner';
import { ClaudeSprintPeople } from './infra/claude/claude-sprint-people';
import { FileClipboard } from './infra/clipboard/file-clipboard';
import { ClaudeIntakeAssistant } from './infra/claude/claude-intake-assistant';
import { registerAssistantIpc } from './ipc/assistant';
import { AssistantDesk } from './ipc/assistant-desk';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import {
  SLACK_SHOWN,
  type IntakeItem,
  type IntakeSnapshot,
  type IsoDate,
  type LaunchToken,
  type WorkspaceSnapshot,
} from '@shared/domain';
import { ClaudeLaunchAdvisor } from './infra/claude/claude-launch-advisor';
import { JsonLaunchRecords } from './infra/launch/launch-records';
import { LaunchService } from './infra/launch/launch-service';
import { discoverRepos } from './infra/launch/repos';
import { FakeIterm } from './infra/launch/fake-iterm';
import { HerdrApp, ItermApp } from './infra/launch/terminal-apps';
import { HookEventTail } from './infra/workspace/hook-events';
import { NativeWorkspaceApp } from './infra/workspace/native-app';
import { nodePtySpawn } from './infra/workspace/node-pty-spawn';
import { terminalEnv } from './infra/workspace/terminal-env';
import { JsonSpaceStore, Workspace } from './infra/workspace/workspace';
import { registerWorkspaceIpc } from './ipc/workspace';
import { registerLaunchesIpc } from './ipc/launches';
import { desktop } from './platform/desktop';
import { PlanningService } from './domain/planning-service';
import { JsonProjectStore } from './infra/planning/json-project-store';
import { ApiPlanningReader } from './infra/planning/api-planning-reader';
import { RoutedPlanningSources } from './infra/planning/planning-sources';
import { ClaudePlanningJira } from './infra/claude/claude-planning-jira';
import { ClaudePrdReader } from './infra/claude/claude-prd-reader';
import { registerPlanningIpc } from './ipc/planning';
import { findOnPath } from './platform/search-path';

export interface Composition {
  /** Releases everything the areas hold. Called once, on quit. */
  dispose(): void;
}

export function compose(): Composition {
  const disposers: Array<() => void> = [];

  // ======================================================================== settings
  const settingsStore = new PersistentSettingsStore(new Store({ name: 'settings' }), safeStorage);
  const settings: SettingsStore = settingsStore;
  // e2e only: SAGELIGHT_FAKE_JIRA_API points every Jira request at a local fake and stands in for the token, so a run
  // never reaches a real Jira or the keychain. Any other value is ignored.
  const fakeJira = /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.SAGELIGHT_FAKE_JIRA_API ?? '')
    ? process.env.SAGELIGHT_FAKE_JIRA_API
    : undefined;
  const jiraApi = new JiraApi({
    credentials: () => {
      const { site, email } = settings.get().jira;
      const token = fakeJira ? 'e2e-token' : settings.getJiraToken();
      return site && email && token ? { site, email, token } : null;
    },
    baseUrl: fakeJira,
  });
  registerSettingsIpc({
    settings,
    checkPrerequisites: () =>
      checkPrerequisites({
        exec: execFileText,
        repoFolders: () => settings.get().repoFolders,
        discoverRepos: (roots) => discoverRepos(roots),
      }),
    testJira: () => jiraApi.testConnection(AbortSignal.timeout(20_000)),
    jiraTokenStandIn: fakeJira !== undefined,
    // e2e only: SAGELIGHT_TEST_PET_KEYS adds keys a spec made up, so no spec holds a real key.
    petKeys: petKeysWith(process.env.SAGELIGHT_TEST_PET_KEYS),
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
  // When the review channel last asked for review of each PR; joined onto PR rows as each snapshot goes out.
  const reviewRequests = new SqliteReviewRequestLog(db);
  // The owner's pins and unpins, joined the same way.
  const pins = new SqlitePinStore(db);
  // What the owner has worked on: started tickets they held, remembered as each snapshot goes out, and every item they
  // started Claude on. A row keeps it after the ticket moves to someone else.
  const workedOn = new SqliteWorkedOnStore(db);
  const launchRecords = new JsonLaunchRecords(join(app.getPath('userData'), 'launches.json'));
  const withWorked = (snapshot: IntakeSnapshot) => {
    workedOn.add(underwayTickets(snapshot), clock.now().toISOString() as IsoDate);
    const launched = launchRecords.all().map((record) => record.itemId);
    return withWorkedOn(snapshot, new Set([...workedOn.all(), ...launched]));
  };
  const withRequests = (snapshot: IntakeSnapshot) =>
    withWorked(
      withPins(
        withReviewRequests(withIdeStatuses(snapshot, settings.get().statusTranslations), reviewRequests.latest()),
        pins.all(),
      ),
    );
  const addedItems = new SqliteAddedItemStore(db);
  const addedJiraKeys = () => addedItems.all().flatMap(({ item }) => (item.kind === 'jira' ? [item.externalId] : []));
  const workedJiraKeys = () =>
    [...workedOn.all()].flatMap((id) => (id.startsWith('jira:') ? [id.slice('jira:'.length)] : []));
  // Why the Jira API last stood aside for Claude, reads and writes alike; the Jira chip says so.
  const jiraFallbacks = new JiraFallbacks();
  const jiraRows = new JiraRows({
    api: jiraApi,
    reader: new JiraApiReader(jiraApi),
    fallbacks: jiraFallbacks,
    translations: () => settings.get().statusTranslations,
    addedKeys: addedJiraKeys,
    workedKeys: workedJiraKeys,
  });
  const github = new GhSource({ ignoredReviewers: () => settings.get().ignoredReviewers });
  const intake = new IntakeService({
    sources: [
      { source: github, cost: 'free' },
      {
        // Late-bound: `intake` exists by the time a fetch asks for a row.
        source: new ClaudeJiraSource(claude, addedJiraKeys, workedJiraKeys, {
          rows: jiraRows,
          knownItem: (id): IntakeItem | null => intake.get(id),
        }),
        cost: 'claude',
      },
      ...(SLACK_SHOWN
        ? [
            {
              source: new ClaudeSlackSource(claude, new GhReviewLookup(() => settings.get().ignoredReviewers)),
              cost: 'claude' as const,
            },
          ]
        : []),
      { source: new ClaudeAlertSource(claude), cost: 'claude' },
    ],
    knownRefreshers: [jiraRows],
    // A full refresh reads the review channel too; the watcher below also reads it on its own clock.
    claudeJobs: [{ name: 'review channel', run: (): Promise<void> => reviewWatcher.runNow() }],
    prioritizer: new ClaudePrioritizer(claude),
    fallback: new HeuristicPrioritizer(clock),
    repository: new SqliteIntakeRepository(db),
    feedbackStore: new SqliteFeedbackStore(db),
    itemStateStore: new SqliteItemStateStore(db),
    addedItemStore: addedItems,
    clock,
    publish: (snapshot) => broadcast(IPC.intake.snapshot, withRequests(snapshot)),
    autoRefresh: settings.get().autoRefresh,
  });
  // GitHub PRs are mapped with the ignored reviewers, so a change to them re-reads GitHub at once (free: gh only).
  let ignoredReviewers = settings.get().ignoredReviewers.join(',');
  // A change to the status translations relights every row at once.
  let translations = JSON.stringify(settings.get().statusTranslations);
  disposers.push(
    settingsStore.onChanged((next) => {
      intake.settingsChanged(next.autoRefresh);
      if (JSON.stringify(next.statusTranslations) !== translations) {
        translations = JSON.stringify(next.statusTranslations);
        broadcast(IPC.intake.snapshot, withRequests(intake.snapshot()));
      }
      if (next.ignoredReviewers.join(',') === ignoredReviewers) return;
      ignoredReviewers = next.ignoredReviewers.join(',');
      intake
        .refresh('free')
        .catch((error: unknown) => console.error('[intake] refresh for ignored reviewers failed', error));
    }),
  );
  disposers.push(() => intake.dispose());
  intake.start();
  const reviewScan = new ClaudeReviewRequestScan(claude, reviewRequests);
  const reviewWatcher: ReviewRequestWatcher = new ReviewRequestWatcher({
    scan: (signal, prUrls) => reviewScan.run(signal, prUrls),
    prUrls: () =>
      intake
        .snapshot()
        .entries.filter((entry) => entry.item.kind === 'github-pr' && entry.visibility.state === 'active')
        .map((entry) => entry.item.url),
    timers: intervalTimers,
    changed: () => broadcast(IPC.intake.snapshot, withRequests(intake.snapshot())),
    failed: (message) => console.error(`[review channel] ${message}`),
  });
  // e2e runs keep Claude off, so the watcher would only fail.
  if (process.env.SAGELIGHT_CLAUDE !== 'off') reviewWatcher.start();
  disposers.push(() => reviewWatcher.dispose());
  const itemLookup: ItemLookup = intake;
  const referenceAdder = new ReferenceAdder({
    pullRequest: (ref, signal) => github.lookup(ref, signal),
    ticket: (key, signal) => jiraRows.lookup(key, signal),
    intake,
    pin: (item) => {
      pins.set(item.id, true, clock.now().toISOString() as IsoDate);
      broadcast(IPC.intake.snapshot, withRequests(intake.snapshot()));
    },
  });
  registerIntakeIpc({
    intake: {
      snapshot: () => withRequests(intake.snapshot()),
      refresh: (kind) => intake.refresh(kind),
      refreshSource: (sourceId) => intake.refreshSource(sourceId),
      refreshItem: (id) => intake.refreshItem(id),
      get: (id) => intake.get(id),
      removeAdded: (id) => intake.removeAdded(id),
      setPinned: (id, pinned) => {
        pins.set(id, pinned, clock.now().toISOString() as IsoDate);
        broadcast(IPC.intake.snapshot, withRequests(intake.snapshot()));
      },
      reviewRequestLink: (id) => reviewRequestLink(intake.get(id), reviewRequests.latest()),
      addReference: (reference) => referenceAdder.add(reference),
    },
  });

  // ======================================================================== feedback
  registerFeedbackIpc({ intake });

  // ======================================================================== itemState
  registerItemStateIpc({ intake });

  // ======================================================================== assistant
  registerAssistantIpc({
    desk: new AssistantDesk({
      assistant: new ClaudeIntakeAssistant(claude),
      intake,
      enabled: process.env.SAGELIGHT_CLAUDE !== 'off',
    }),
  });

  // ======================================================================== pullRequests
  // A review request, or a message for a Claude session the owner pastes it into. e2e runs copy to a file instead.
  const copies: Clipboard = process.env.SAGELIGHT_FAKE_CLIPBOARD
    ? new FileClipboard(process.env.SAGELIGHT_FAKE_CLIPBOARD)
    : { write: ({ text, html }) => clipboard.write([new ClipboardItem({ 'text/plain': text, 'text/html': html })]) };
  registerPullRequestsIpc({
    items: itemLookup,
    actions: new GhPullRequestActions(),
    clipboard: copies,
    channel: () => settings.get().reviewChannel,
    changed: () => {
      intake
        .refresh('free')
        .catch((error: unknown) => console.error('[intake] refresh after a PR action failed', error));
    },
  });

  // ======================================================================== tickets
  registerTicketsIpc({
    items: itemLookup,
    // e2e runs record the write instead; Claude is off there anyway. Otherwise the Jira API, with Claude as fallback.
    actions: process.env.SAGELIGHT_FAKE_JIRA_WRITES
      ? new RecordingTicketActions(process.env.SAGELIGHT_FAKE_JIRA_WRITES)
      : new ApiTicketActions({
          api: jiraApi,
          fallback: {
            closeWontDo: (ticket, comment, signal) =>
              new ClaudeTicketCloser(claude).closeWontDo(ticket, comment, signal),
            moveTicket: (ticket, to, signal, assignee) =>
              new ClaudeTicketMover(claude).moveTicket(ticket, to, signal, assignee),
            assignTicket: (ticket, assignee, signal) =>
              new ClaudeTicketAssigner(claude).assignTicket(ticket, assignee, signal),
            sprintPeople: (ticket, sprint, signal) =>
              new ClaudeSprintPeople(claude).sprintPeople(ticket, sprint, signal),
          },
          fallbacks: jiraFallbacks,
          translations: () => settings.get().statusTranslations,
        }),
    closed: (itemId) => intake.park(itemId, null),
    translations: () => settings.get().statusTranslations,
    // Only Jira: its status is what changed, so no re-ranking. With the API, a read of that one row; else a Claude
    // scout call.
    moved: (itemId) => {
      (jiraApi.configured() ? intake.refreshItem(itemId) : intake.refreshSource('jira')).catch((error: unknown) =>
        console.error('[intake] Jira refresh after a move failed', error),
      );
    },
    // A failed write may have left part of it done (moved but not assigned, commented but not closed). With the API,
    // re-read that one row so the retry starts from Jira's state; without it, a Claude scout is too dear for an error.
    failed: (itemId) => {
      if (!jiraApi.configured()) return;
      intake
        .refreshItem(itemId)
        .catch((error: unknown) => console.error('[intake] Jira refresh after a failed ticket action failed', error));
    },
  });

  // ======================================================================== launches
  const userData = app.getPath('userData');
  const runners = {
    run: (file: string, args: readonly string[]) => desktop.runTerminalApp(file, args),
    query: (file: string, args: readonly string[]) => desktop.queryTerminalApp(file, args),
  };
  // e2e only: SAGELIGHT_FAKE_ITERM stands in for iTerm, running each tab's command in the background and recording
  // each call in the file it names, so a spec can type into a fake Claude's session as Sagelight would.
  const fakeIterm = process.env.SAGELIGHT_FAKE_ITERM ? new FakeIterm(process.env.SAGELIGHT_FAKE_ITERM) : null;
  if (fakeIterm) disposers.push(() => fakeIterm.dispose());
  const claudeBinary = findOnPath('claude', process.env.PATH, process.platform) ?? 'claude';
  const workspaceDir = join(userData, 'workspace');
  mkdirSync(join(workspaceDir, 'events'), { recursive: true });
  // What the Workspace looked like at the last change, so only a Space that just finished or needs you chimes.
  let lastWorkspace: WorkspaceSnapshot | null = null;
  const workspace = new Workspace({
    spawn: nodePtySpawn,
    store: new JsonSpaceStore(join(workspaceDir, 'spaces.json')),
    eventsDir: join(workspaceDir, 'events'),
    newId: () => randomUUID(),
    env: () => terminalEnv(),
    shell: process.env.SHELL || '/bin/zsh',
    claudeBinary,
    changed: (snapshot) => {
      broadcast(IPC.workspace.changed, snapshot);
      const chime = chimeFor(lastWorkspace, snapshot);
      lastWorkspace = snapshot;
      if (chime !== null && settings.get().workspaceChime) desktop.chime(chime);
    },
    output: (terminalId, data) => broadcast(IPC.workspace.data, { terminalId, data }),
    itemOf: (spaceId) =>
      launchRecords.all().findLast((record) => record.app === 'native' && record.handle === spaceId)?.itemId,
  });
  lastWorkspace = workspace.snapshot();
  const hookEvents = new HookEventTail(join(workspaceDir, 'events'), (terminalId, payload) =>
    workspace.hookEvent(terminalId, payload),
  );
  hookEvents.start();
  // Claude conversations still going when the app last stopped pick up where they were.
  workspace.resumeInterrupted();
  disposers.push(() => {
    hookEvents.dispose();
    workspace.dispose();
  });
  registerWorkspaceIpc({ workspace });

  const launches = new LaunchService({
    items: itemLookup,
    allItems: () => intake.snapshot().entries.map((entry) => entry.item),
    records: launchRecords,
    settings,
    advisor: new ClaudeLaunchAdvisor(claude),
    repos: (roots) => discoverRepos(roots),
    apps: {
      iterm: new ItermApp(fakeIterm?.runners ?? runners, join(userData, 'launches')),
      herdr: new HerdrApp(runners),
      native: new NativeWorkspaceApp(workspace, (spaceId) => broadcast(IPC.workspace.reveal, spaceId)),
    },
    clipboard: copies,
    pickFolder: (title, startAt) => desktop.pickFolder(title, undefined, startAt ?? undefined),
    exists: existsSync,
    // Resolved once; Finder-launched apps already have the tool folders on PATH (index.ts).
    claudeBinary,
    briefsDir: join(userData, 'briefs'),
    newToken: () => randomUUID() as LaunchToken,
    home: homedir(),
  });
  registerLaunchesIpc({ launches });

  // ======================================================================== maintenance
  registerMaintenanceIpc({
    worktrees: new WorktreeJanitor({
      exec: execFileText,
      repos: () => discoverRepos(settings.get().repoFolders),
      fs: nodeWorktreeFs,
      home: homedir(),
      now: () => new Date(),
    }),
    temp: new TempJanitor({ exec: execFileText, folder: claudeTempFolder, now: () => new Date() }),
    docker: new DockerJanitor(execFileText),
    windows: new FinishedWindows({
      windows: () => launches.openWindows(),
      entries: () => withIdeStatuses(intake.snapshot(), settings.get().statusTranslations).entries,
      close: (app, handle) => launches.closeWindow(app, handle),
    }),
  });

  // ======================================================================== planning
  // Epics through the Jira API (Claude when it is unavailable), RFCs through Confluence's API, PRDs through Claude and
  // the owner's Google Drive connector. Projects are files in Settings → Planning's folder.
  const planningApi = new ApiPlanningReader(jiraApi);
  registerPlanningIpc({
    planning: new PlanningService({
      store: new JsonProjectStore(() => settings.get().planningFolder),
      sources: new RoutedPlanningSources({
        api: planningApi,
        claude: new ClaudePlanningJira(claude, () => settings.get().jira.site),
        prd: new ClaudePrdReader(claude),
        fallbacks: jiraFallbacks,
      }),
      clock,
      newId: () => randomUUID(),
    }),
  });

  return {
    dispose: () => {
      for (const dispose of disposers.reverse()) dispose();
    },
  };
}
