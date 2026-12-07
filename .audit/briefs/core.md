# Core/data area (branch feat/v1-core)

Goal: settings, persistence, the three sources, the prioritizers, the inbox service and their IPC. The owner steers the
ranking with bump-with-reason, and can park and snooze items. Read design §6.3–6.6a, §6.9, and the refresh-cadence
paragraph in §6.4. Nothing exists yet on this branch beyond feat/v1.

## Settled facts
- A spike proved that the Agent SDK (0.3.337) reaches the owner's claude.ai Jira and Slack connectors, using:
  - `settingSources: ['user']`
  - `permissionMode: 'dontAsk'`
  - an `allowedTools` list
  - `outputFormat: { type: 'json_schema', schema }`, with the answer in `structured_output` on the result message

  Jira took 14 s and cost $0.28. Slack took 15 s and cost $0.16.
- The model invents Slack ids. Ask for the channel id plus the message `ts`, and build `externalId` and the URL yourself.
- Packaged builds need `pathToClaudeCodeExecutable: claudeExecutablePath()` (`src/main/paths.ts`).
- The scout agents list read-only tools by name (`resources/agents/*.md`). Pass each scout's `tools` as `allowedTools`.
  The prioritizer gets an empty list.

## You own (edit nothing else)
- New files in `src/main/domain/` (never `ports.ts`) and `src/main/infra/{settings,sqlite,github,claude}/**`.
  `infra/settings/defaults.ts` and `in-memory-settings-store.ts` are yours; keep the in-memory store as a test fake.
- `src/main/ipc/{inbox,feedback,itemState,settings}.ts`.
- The composition.ts `settings`, `inbox`, `feedback` and `itemState` import groups and blocks. Keep the bindings
  `settings: SettingsStore` and `itemLookup: ItemLookup`. Read `agentCatalog` from the agents block. On this branch it
  is a placeholder whose `core()` throws, so Jira and Slack must show a source error rather than crash.
- `tests/e2e/inbox.spec.ts`, and unit tests next to your sources.

## Data shape
- `InboxService` is the single owner of inbox state. Keep the logic pure: `reduce(state, event)` plus
  `toSnapshot(state, now)`.
  - Events: refresh started, source finished (ok, error or needs-setup), ranking applied, bump, park, snooze, restore,
    snooze expired, settings changed.
  - The shell does all I/O: sources run in parallel with a 90 s timeout each; it persists; it broadcasts
    `IPC.inbox.snapshot`; it runs the 1-minute snooze timer and the auto-refresh timers.
  - No booleans that must stay in sync. Use the `SourceStatus` and `ItemVisibility` unions.
  - A failed source keeps its last good items.
- Pure functions, each with tests:
  - the fingerprint
  - heuristic ranking
  - bump reordering (one step, or to the edge)
  - a parked item returns when its fingerprint changes, and sets `changedSincePark`
  - snooze expiry
  - the free-refresh merge: a GitHub-only auto-refresh keeps the Claude ranks for known items, places new items by
    heuristic, and never calls Claude
- Sources implement `ItemSource` and validate with zod at the boundary.
  - `GhSource` runs `gh` through `execFile`, preferably as one `gh api graphql` call. It pulls review requests, the
    owner's open PRs with CI state and review decision, and issues assigned to the owner. `workspaceKey` is
    `owner/repo`.
  - `ClaudeJiraSource` pulls assigned unresolved issues, plus "ready to pick up": unassigned tickets in the first
    column of the owner's open sprint, marked `metadata.assignment = 'unassigned'`. `workspaceKey` is the project key.
  - `ClaudeSlackSource` pulls unanswered DMs and @mentions from the last 7 days.
  - The Claude sources retry once, passing the zod error back, then throw.
- Prioritizers:
  - `SdkClaudeRunner` implements `ClaudeRunner`. It takes an AbortController, and sets `ANTHROPIC_API_KEY` in its env
    only when `settings.getApiKey()` returns a key.
  - `ClaudePrioritizer` uses the `prioritizer` core prompt with the newest 50 active feedback entries and today's date.
    It validates with zod and appends any items the model left out.
  - `HeuristicPrioritizer` is the fallback and sets `rankingNotice`.
- SQLite: `better-sqlite3` at `<userData>/sagelight.db`, with versioned migrations covering items, rankings,
  refresh_runs, feedback and item_state. Implement `InboxRepository`, `FeedbackStore` and `ItemStateStore`, and inject
  the db path. The last snapshot and display order load at startup.
- Settings: `electron-store` + `safeStorage`, with Electron values injected.
  - `checkPrerequisites` checks `claude --version` (bundled binary, else PATH) and `gh auth status`.
  - `pickFolder` calls `desktop.pickFolder`.
- IPC:
  - inbox: `getSnapshot`; `refresh`, which joins a refresh already running; `openExternal`, which accepts http(s)
    only and calls `desktop.openExternal`
  - feedback: all four calls
  - itemState: `park`, `snooze` and `restore`. Park with a reason also records `down` feedback.
  - settings: all five calls. Changing `autoRefresh` reschedules the timers.
- `itemLookup` is the InboxService.

## Bar
- Unit tests for every pure function.
- Contract tests for each ItemSource:
  - GhSource against recorded gh JSON fixtures, with exec injected
  - the Claude sources against a fake `ClaudeRunner`, including invalid output that forces the retry
- Fixtures must be **invented**. Never commit the owner's real ticket or message text.
- e2e (background mode, temp userData):
  - `refresh()` with the real `gh` (already logged in) reports GitHub `ok`
  - Jira and Slack report `error` (placeholder catalog) and the app stays up
  - a bump reorders and writes a feedback row
  - park hides an item, and restore brings it back
  - after a relaunch, the last snapshot loads from SQLite before any refresh
  - `openExternal` records a desktop call
- Live check, run once at about $1: a Vitest file gated by `SAGELIGHT_LIVE=1`. Wire the real `SdkClaudeRunner` with a
  minimal test catalog that parses `resources/agents/*.md`. Run Jira, Slack and the Claude prioritizer, then paste the
  counts, timings and cost.
