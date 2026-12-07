# Sagelight IDE — Design

Status: approved; amended 2026-12-07 with sessions, hand-offs and alerts (§6.11–6.13), owner-confirmed PR merges (§6.4), and focus modes with an on-call alerts source (§6.14); amended again 2026-12-07 with closing the owner's own PRs and ignored reviewers (§6.4), Slack review requests under Support and collapsible groups (§6.14); amended again 2026-12-07 with Intake (the former Inbox), a top bar in place of the sidebar, and agents run from the repo (§6.7, §6.10, §6.11); amended again 2026-12-07 with the terminal in its own window, Start picking up a Jira ticket with the owner's skill, and Investigate as the only hand-off (§6.8, §6.10–6.13) · Date: 2026-12-06

## 1. Intent

Sagelight is a personal desktop "command center" built like an IDE. Its job is to help one person (the owner) **dispatch and prioritize work**. On refresh it pulls work from Jira, Slack and GitHub, has a Claude agent rank it into one list, **Intake**, and lets the owner steer that ranking by bumping items up or down with a reason. The agent learns from those reasons on later refreshes. A terminal window beside it runs shells, apps and Claude Code sessions, so the owner can act on an item without leaving the app.

Why: work arrives on several channels at once, with no single prioritized view. Sagelight is that view, and the owner's own preferences drive it.

## 2. Goals

1. A standalone desktop app for macOS, Windows and Linux.
2. A **Refresh** that gathers items from Jira, Slack and GitHub and produces one ranked list, Intake.
3. Each Intake card shows its **kind** (Jira ticket, Slack message, GitHub PR/issue), title, source link, the agent's one-line ranking rationale, and its **horizon** (short-term or long-term).
4. The owner can **bump items up or down with a reason**. Bumps reorder the list right away and are fed to the prioritizer on every later refresh.
5. The owner can **clear items locally**: *Done/Dismiss* (hidden until the item changes at its source) and *Snooze until <date>*. Nothing changes in Jira, Slack or GitHub.
6. A **terminal window** with tabs that can run a shell, `claude`, or any command.
7. An **agents folder**, `resources/agents/` in the repo, of markdown sub-agent definitions that the owner edits in any editor. The prioritizer itself is one of these files, so the owner can rewrite how ranking works.
8. Code built on **SOLID** principles (see §6).
9. A local `make publish` that builds installers for all three OSes from the owner's Mac, with no paid CI.

## 3. Non-goals (v1)

- Multiple users, teams, shared queues, cloud sync.
- Taking outbound actions on the owner's behalf (posting to Slack, moving Jira tickets, commenting on PRs). v1 is read-only toward external systems, **except** merging a PR, or closing the owner's own PR without merging, when the owner confirms (§6.4).
- A code editor. "IDE" here means the layout (top bar, main view, terminal window), not editing source.
- Mobile or web builds.
- Claude Code as a source of items. Claude Code is only the engine: it runs the agents and the terminal sessions.
- Auto-update, code signing and notarization. These are noted in §9 for later.
- **Ship it** (an agent chain that takes a Jira ticket to a reviewed PR, writing to Jira and GitHub). Deferred to v2 so v1 stays read-only apart from merging and closing PRs.

## 4. Anti-goals (failure even if it "works")

- The app posts, comments or changes anything externally without an explicit click. The external writes in v1, merging a PR and closing the owner's own PR without merging, each take a click plus an inline confirm.
- A refresh hangs silently. Every source must show progress and fail in isolation.
- The ranking ignores the owner's feedback, or the owner can't see why something ranked where it did.
- Secrets or tokens are stored in plaintext app files.
- Adding a new source or agent means editing the core Intake and prioritizer code.

## 5. Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **Electron + TypeScript + React** | Bundles Chrome and Node (~150 MB installer, higher memory). One language end to end. Runs the Claude Agent SDK and node-pty natively; both are proven on all three OSes (VS Code uses node-pty). | **Chosen.** The owner picked it on this recommendation. |
| Tauri (Rust core + web UI) | ~10 MB installer, lower memory. The Agent SDK only exists in TS/Python, so it needs a bundled Node sidecar: two runtimes and harder packaging. | Rejected |
| Self-hosted web app + Docker | Runs anywhere with a browser, but isn't a standalone app, and exposing a remote shell needs auth hardening. | Rejected. The owner wants a standalone app. |
| Native per-OS (Swift/WinUI), Flutter | Needs a separate app per OS, or has no mature terminal/agent support. | Rejected |

## 6. Architecture

### 6.1 Process model

```
┌──────────── Electron main process (Node) ────────────┐
│ composition root (wires all services, DIP)          │
│  RefreshOrchestrator ─► ItemSource[] (Jira/Slack/GH)│
│                     └─► Prioritizer (Claude agent)  │
│  FeedbackStore · IntakeRepository (SQLite)          │
│  AgentCatalog (resources/agents) · TerminalHost     │
│  SettingsStore (electron-store + OS keychain)       │
└──────────────▲───────── typed IPC ──────────────────┘
               │ preload (contextBridge, isolated)
┌──────────────┴──── Renderer (React + TS) ───────────┐
│ Main window: top bar (Intake · Settings) · view     │
│ Terminal window: one tab per session                │
└─────────────────────────────────────────────────────┘
```

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. The renderer reaches the main process only through a typed `window.sagelight` API exposed by the preload script.
- One shared module (`src/shared/`) holds the IPC contract types and domain types, imported by both sides.

### 6.2 How SOLID is applied

- **S (single responsibility):** fetching (`ItemSource`), ranking (`Prioritizer`), persistence (`*Repository`/`*Store`), orchestration (`RefreshOrchestrator`), terminals (`TerminalHost`) and agent-file parsing (`AgentCatalog`) are separate classes. React components only render; hooks/services talk to IPC.
- **O (open/closed):** a new source is a new class that implements `ItemSource`, registered in the composition root. Orchestrator, prioritizer and UI don't change. The UI renders item kinds from a `kind → presentation` registry.
- **L (Liskov):** every `ItemSource` must return normalized `IntakeItem[]` or throw a typed `SourceError`. The orchestrator treats all sources the same. Contract tests run against each implementation.
- **I (interface segregation):** small interfaces (`ItemSource`, `Prioritizer`, `FeedbackReader`/`FeedbackWriter`, `TerminalHost`, `AgentCatalog`). The renderer API is split by area (`intake`, `feedback`, `itemState`, `pullRequests`, `terminals`, `settings`).
- **D (dependency inversion):** services depend on interfaces in `src/main/domain/`. Concrete classes (Claude SDK, `gh`, SQLite, node-pty) live in `src/main/infra/` and are wired only in `src/main/composition.ts`. Tests use in-memory fakes.

### 6.3 Core domain types (sketch)

```ts
type ItemKind = 'jira' | 'slack' | 'github-pr' | 'github-issue' | 'alert';
type Horizon = 'short' | 'long';

interface IntakeItem {
  id: string;            // stable: `${kind}:${externalId}`
  kind: ItemKind;
  title: string;
  summary: string;
  url: string;
  source: { system: string; externalId: string };
  metadata: Record<string, string | number | boolean>; // priority, due, channel, CI state…
  updatedAt: string;     // ISO
}

interface RankedItem extends IntakeItem {
  rank: number; score: number; horizon: Horizon; rationale: string;
}

interface PriorityFeedback {
  id: string; itemId: string; itemSnapshot: Pick<IntakeItem,'kind'|'title'|'metadata'>;
  direction: 'up' | 'down'; reason: string; createdAt: string; active: boolean;
}

interface ItemSource { readonly id: string; fetch(signal: AbortSignal): Promise<IntakeItem[]>; }
interface Prioritizer { rank(items: IntakeItem[], feedback: PriorityFeedback[], signal: AbortSignal): Promise<RankedItem[]>; }
```

### 6.4 Sources (v1)

Each source runs on its own with a timeout. Its status (`idle | running | ok | error`) streams to the UI.

| Source | Mechanism | What it pulls |
|---|---|---|
| Jira | Claude Agent SDK `query()` limited to read-only Atlassian MCP tools; returns JSON validated with zod | Unresolved issues assigned to the owner, with priority, status, sprint and due date; plus **ready to pick up**: unassigned tickets in the first column of the owner's open sprint (`metadata.assignment = 'unassigned'`). The run also lists the keys `assignee = currentUser() AND sprint in openSprints() AND resolution = Unresolved` returns, and code sets `metadata.sprint` only for those and for ready tickets, so a ticket left in a closed sprint does not count as sprint work |
| Slack | Agent SDK `query()` limited to the Slack MCP tools; JSON validated with zod | DMs and @mentions from the last 7 days that the owner hasn't answered; in the same run, messages from the last 7 days in the on-call channels (`settings.onCall.channels`) that nobody has answered (`metadata.onCall = true`); and **review requests**: messages and thread replies from the last 7 days in the review channels (`settings.support.channels`, names or ids, default `gg-devs`) that ask for a review of a PR, doc, spike or design, that the owner did not write and has neither answered nor reacted to, and that also @mention the owner, sit in a thread the owner posted in, or nobody else has answered yet (a busy channel otherwise floods Support: 38 of 40 items in one live run), plus DMs and mentions asking the owner for one (`metadata.reviewRequest = true`). The flag counts only in a review channel, a DM or a mention |
| GitHub | `gh` CLI (one `gh api graphql` call), no LLM | PRs awaiting the owner's review, the owner's open PRs with failing CI or changes requested, and issues assigned to the owner. Each PR carries its approvers (`approvedBy`: logins whose latest review approves, leaving out `settings.ignoredReviewers`, default `wott-pr-approver`, matched ignoring case and a `[bot]` suffix; those go to `ignoredApprovers`, and a PR only they approved reads `review-required`), merge state, the repo's allowed merge methods, its base branch and when it was opened (`createdAt`) |
| Alerts | Agent SDK `query()` limited to read-only tools of the owner's `litellm-datadog` and `litellm-sentry` MCP servers (user scope, `~/.claude.json`); JSON validated with zod | For the teams in `settings.onCall.teams`: Datadog monitors in Alert or Warn tagged `team:<team>`, active Datadog incidents for the team, and unresolved Sentry issues assigned to `#<team>` seen in the last 24 h. At most 25. Item kind `alert`, with `provider`, `alertType`, `alertId`, `severity`, `team` and `status`. With no team set it shows "needs setup" |

Why GitHub uses `gh`: it's deterministic, fast and free. The owner's GitHub MCP is also currently failing to connect, while `gh` is installed and logged in.

MCP access: the Agent SDK loads the owner's Claude Code configuration (`settingSources: ['user']`), so it reuses the claude.ai Atlassian and Slack connectors that are already connected. **This must be confirmed by a spike in plan step 1.** Fallback: the owner configures local MCP servers (stdio/HTTP with tokens) under Settings, and the SDK gets them through `mcpServers`.

Delivery order (so the spike's result never blocks v1): the GitHub source (via `gh`) ships first and works on its own. If the spike fails, the Jira and Slack sources show a **"needs setup"** chip linking to Settings → MCP servers, and the rest of the app works without them. New integrations are added later as new `ItemSource` classes.

Refresh cadence: model-free sources (GitHub) auto-refresh every 5 minutes (`autoRefresh.free`). The Claude scouts and re-ranking would cost about $2.00–2.80 per run at API prices (measured 2026-12-07: Jira $0.31–0.45, Slack $0.20 before review channels and $1.38 with `gg-devs`, ranking $0.28, plus alerts $0.71 once a team is set). That is billed only when an API key is set; through Claude Code's own login a run counts toward the Claude plan's usage limits instead, and Settings says which applies. Either way, by default they run only on a manual Refresh (`autoRefresh.claude = null`, configurable). A free refresh re-ranks only when the item set changed; new items go to the heuristic position until the next Claude ranking. When a source fails, its **last good list stays** and the failure shows on its status chip.

**PR merges and closes (the only writes).** A PR row's **Merge** menu (key `m`) lists the repo's allowed methods (squash, merge, rebase) when GitHub would merge it: merge state clean, unstable or has_hooks. Otherwise it shows why, disabled: draft; "Needs an approval from someone other than wott-pr-approver" when only ignored reviewers approved; blocked, behind the base, conflicts, or unknown. Picking a method opens an inline confirm, "Squash and merge owner/repo#N into main?"; only Confirm merges. Main runs `gh pr merge <url> --<method>` through `execFile`, with no `--admin`, `--auto` or `--delete-branch`, so branch protection and the repo's own auto-delete setting apply. It refuses anything but a PR, or a method the repo does not allow, before it calls GitHub. A failure shows gh's error on the row; a merge that lands starts the free GitHub refresh, which drops the PR because its live state is no longer open. On the owner's own PR the menu ends, set apart, with **Close without merging**: an inline confirm, "Close owner/repo#N without merging?", then main runs `gh pr close <url>` with no `--delete-branch` and no comment, so the branch stays and the PR can be reopened on GitHub. Main refuses to close anything but the owner's own PR, and a close that lands starts the same free refresh. Changing `ignoredReviewers` in Settings → GitHub ("Ignore reviews from") starts a free refresh too. Hand-off sessions stay blocked from `gh pr merge`, `gh pr close` and `gh pr reopen` (§6.12).

Auth: Claude calls use the owner's existing Claude Code login. If an `ANTHROPIC_API_KEY` is set in Settings, it takes precedence and is stored in the OS keychain via Electron `safeStorage`.

### 6.5 Prioritizer

- `ClaudePrioritizer` uses the Agent SDK with **no tools**. Its system prompt comes from `resources/agents/prioritizer.md` (the owner can edit it).
- Input: all normalized items, plus the active feedback entries (newest first, capped at 50), plus today's date.
- Output: a JSON list `{id, rank, score 0–100, horizon, rationale}`, validated with zod. Items the model leaves out are appended at the bottom with the rationale "unranked".
- The owner's own open, non-draft PRs weigh more than other items of the same urgency, oldest (`createdAt`) first: the per-run prompt says so, and the heuristic adds 15 points and breaks ties by `createdAt`.
- If the call fails, Intake falls back to a deterministic `HeuristicPrioritizer` (by source priority and due date) and shows a banner. This is another implementation of the same interface.
- Model is configurable per role in Settings. Defaults: `claude-sonnet-5-5` for source fetching, `claude-opus-5-5` for ranking.

### 6.6 Feedback loop

1. The owner clicks ↑ or ↓ on a card. A small inline field asks for a reason (required, one line).
2. The card moves up or down one position right away. Holding Shift moves it to the top or bottom.
3. A `PriorityFeedback` row is saved. The Preferences view, which listed every entry to turn off (`active=false`) or delete, is gone for now; the owner will bring it back.
4. On the next refresh the prioritizer gets the active feedback as guidance. The model decides the final order, so the list is re-ranked; a bump is not a permanent pin. Each card's rationale should mention feedback when it was a factor.

### 6.6a Local item state (park / snooze)

- Card actions: **Park** ("waiting on something", optional reason) and **Snooze until…** (presets: later today, tomorrow, next week, or a date).
- Stored in an `item_state` table: `{itemId, state: 'parked'|'snoozed', until?, reason?, fingerprint, createdAt}`. `fingerprint` is a hash of the source fields that mean "something changed" (`updatedAt`, status, reply count).
- A parked item comes back automatically, flagged "changed", when its fingerprint changes at the source. A snoozed item comes back once `until` passes (checked on each refresh and on a 1-minute timer).
- Hidden items are **left out of ranking input**. A park with a reason is also saved as `down` feedback, so the prioritizer learns from it.
- The **Hidden** filter lists parked and snoozed items, each with a Restore button.

### 6.7 Agents folder

- Location: `resources/agents/` in the repo, holding `prioritizer.md`, `jira-scout.md`, `slack-scout.md` and `alert-scout.md`. The owner edits agents there, and those files are what runs: a dev run (`make run`) reads the repo folder, and a packaged app reads the copy it was built with (`<resources>/agents`). There is no copy in the app data folder, no override and no folder setting. An older install's `<userData>/agents` stays on disk, unread.
- Format: the same as Claude Code sub-agents, so the files work in both places:
  ```md
  ---
  name: jira-scout
  description: Finds Jira work that needs my attention
  tools: mcp__claude_ai_Atlassian_MCP__searchJiraIssuesUsingJql
  model: claude-sonnet-5-5
  ---
  <system prompt>
  ```
- `AgentCatalog` reads the folder each time a run needs an agent, so an edit applies to the next run, with no restart. The Jira, Slack and alert sources use the `jira-scout`, `slack-scout` and `alert-scout` prompts. Any other agent files are passed to SDK queries as `agents` definitions, so they can be delegated to.
- The Agents view is gone for now. A terminal profile can still start `claude --agent <name>` with a definition from this folder.

### 6.8 Terminal window

**Hidden for now** (owner, 2026-12-07): `settings.sessionsEnabled`, default false and absent from the Settings view, hides Start, Hand off and the Start shortcut hint, so the terminal window never opens. The code and its e2e spec stay, with the spec switching the setting on, until a Work tab gives sessions a home.

- xterm.js (with fit and web-links add-ons) in the renderer. node-pty in the main process, behind `TerminalHost` (`spawn`, `write`, `resize`, `kill`, `onData`, `onExit`).
- Terminals live in their own window, **Sagelight Terminal**: the same renderer loaded with `?view=terminal`, with the app's icon and theme. The main window has no terminal panel. Tabs fill the window; the new-tab menu offers the default shell (`$SHELL`, or PowerShell on Windows), `claude`, and custom commands saved in Settings.
- Main creates the window on the first Start or hand-off and waits for its page to load before it starts the session, so the tab sees the first output. Start and hand-offs show the window and select the new tab. Closing the window hides it and the sessions keep running; a tab's × ends its session. While sessions run and the window is hidden, the top bar's right side shows **Terminal · N**, which shows it again.
- Every show and focus goes through `desktop.showWindow` (`src/main/platform/desktop.ts`). In background mode (`SAGELIGHT_BACKGROUND=1`) windows stay hidden and unfocusable, and the call is only recorded. A lint rule rejects any other `.show()`, `.focus()`, `.showInactive()` or `.moveTop()` call in main.
- Session events go to every window. The terminal window follows a theme change through the `localStorage` event the main window's change fires.
- **Start** (button or `Enter`) appears on Jira items only. It runs the owner's pick-up skill on the ticket in a new tab named for the key: `claude --settings <hooks> --disallowedTools=… -- "/personal_scripts:pick-up-ticket <KEY>"`. The skill name is one constant, `PICK_UP_SKILL`. Main refuses anything but a Jira item, and any key that does not match `^[A-Z][A-Z0-9_]*-\d+$`, before it asks for a folder. The prompt is an argv entry after `--`, never shell text, and it carries only the key.
- Working directory for Start and hand-off tabs: Settings keeps a **workspace map** of keys to local folders. The key is a GitHub `owner/repo` or a Jira project key (e.g. `org/repo → ~/git/repo`, `PLAT → ~/git/platform`). With no mapping, the app shows a folder picker once and saves the choice under that key. Plain shell tabs open in `$HOME`.
- Working-directory resolution order: workspace map, then `<projectsDir>/<repo name>` if it exists, then a one-time folder picker.
- **Hand-off briefs are written to a file** under `<userData>/briefs/` and the session is spawned with an argv array naming that file. Text from Jira, Slack or GitHub is never passed through a shell.
- Terminals are killed on app quit, whether or not the terminal window is showing.

### 6.11 Sessions and status

- Every terminal is a **session** with a status: `working`, `needs-you`, `stopped` (with the `done:` / `blocked:` / `needs-decision:` / `failed:` line), or `exited`. Its tab in the terminal window shows the status as a dot, and the line as the tab's tooltip. The sidebar's sessions list is gone for now; a Work tab between Intake and Settings may bring sessions back.
- Status comes from Claude Code hooks, not screen scraping. Claude sessions are launched with `--settings <file>` that registers `UserPromptSubmit`, `PreToolUse`, `Notification` and `Stop` hooks. Each hook runs a tiny bundled script that appends `{terminalId, event, claudeSessionId, ts}` to `<userData>/sessions/<terminalId>.jsonl`. The main process watches that folder and runs a small state machine per session.
- On `Stop`, the last assistant line is read from the transcript path the hook provides. Sessions Sagelight starts are told (in the brief) to end with one line starting `done:`, `blocked:`, `needs-decision:`, `failed:` or `quiet:`.
- **Past sessions**: finished Claude sessions are still recorded (`<userData>/sessions/past.json`). Their list and its Resume button left with the sidebar, so the app offers no resume for now; `claude --resume <claudeSessionId>` in a terminal still works.

### 6.12 Hand-offs

Jira items have a **Hand off** menu that starts a Claude session that works on its own, shown in the terminal window like Start:

| Hand-off | On | Where it runs | Permissions |
|---|---|---|---|
| Investigate it | Jira ticket | the repo folder (cwd resolution above) | read-only tools; reports findings |

Other kinds have no Start and no Hand off until a Work tab exists. The Review it and Try to get checks passing hand-offs are gone, and with them the worktrees under `<userData>/worktrees/`; any left on disk stay there, untouched. A recorded past session from a removed hand-off still loads, as a plain session.

### 6.13 Alerts

- When a session moves to `needs-you`, or stops with `done` / `blocked` / `needs-decision` / `failed`, the app shows an OS notification whose body is the one-line reason. `quiet:` raises nothing.
- The Dock/taskbar badge counts sessions in `needs-you` or `needs-decision`. Clicking a notification shows the terminal window and selects that session's tab.
- Toggle: `settings.notifications`. Costs nothing: it reads hook output, with no model calls.

### 6.14 Focus modes

The owner can focus Intake on a kind of work. A **Focus** bar above the filters has three toggle chips, any number on, none by default: **Features**, **Support** and **On-Call**. Each chip counts the items it would pull up. The selection is the setting `focus` (stored in Features, Support, On-Call order), so it survives a restart.

The list is a stable partition of the entries the kind, horizon and Hidden filters let through, so ranking and bumps still order each group. An item lands in the first group it matches:

1. One group per selected focus, in the order Features, Support, On-Call. Features: Jira work and GitHub issues; sprint work first (in progress or in review, then to do or backlog), then the rest. Support: PRs waiting on the owner's review and Slack review requests (`reviewRequest`). On-Call: Slack messages from the on-call channels, and alerts.
2. **Everything else**, in display order. The owner's open PRs have no group of their own: they rank higher instead (§6.5).

Each non-empty group gets a small header saying why its items sit there. With no focus the list has no headers. Clicking a header (chevron, label and count) collapses or expands its group; the collapsed groups are the setting `collapsedGroups`, so they stay collapsed after a restart. j/k walk the grouped order and skip collapsed rows. The rank number on each row stays the prioritizer's, so a focused list can read 2, 9, 11.

Settings → **On-Call** holds `onCall.channels` (Slack channel names; a leading `#` is stripped) and `onCall.teams` (Datadog team tags and Sentry teams). The default channel is `ask-grownups-growth-squad`: the owner asked for `#ask-grownups-growth`, and that is the channel's real name. Settings → **Support** holds `support.channels` ("Review channels"), default `gg-devs` (`C0AD8RZAEM6`), where the owner's team asks for reviews.

### 6.9 Persistence

- SQLite via `better-sqlite3` in the app data dir. Tables: `items` (latest snapshot per id), `rankings` (per refresh run), `refresh_runs` (time, per-source status), `feedback`, `item_state`.
- Intake shows the last ranking at startup, so the app is useful before a refresh finishes.
- Settings are kept with `electron-store`; secrets go through `safeStorage`.
- Past Claude sessions (§6.11) live in `<userData>/sessions/past.json`, owned by the sessions area (kept out of the shared database on purpose).

### 6.10 UI layout

```
┌──────────────────────────────────────────────────────────┐
│ ◆ Sagelight    Intake    Settings        >_ Terminal · 2 │
│                ‾‾‾‾‾‾                                    │
├──────────────────────────────────────────────────────────┤
│ Intake 12          [⟳ Refresh]  Jira ✔  Slack …  GH ✔    │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ 1 [JIRA] PLAT-123 Fix login timeout          short ↑↓│ │
│ │   Due tomorrow; blocks release. (bumped: "…")        │ │
│ ├──────────────────────────────────────────────────────┤ │
│ │ 2 [SLACK] @dana in #eng: "can you review…"         ↑↓│ │
│ │ 3 [PR] org/repo#42 Review requested          short ↑↓│ │
│ └──────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────┘

┌─ Sagelight Terminal ─────────────────────────────────────┐
│ [● zsh] [● PLAT-123] [+]                                 │
│ $ _                                                      │
└──────────────────────────────────────────────────────────┘
```
Filters across the top of Intake: kind (Jira / Slack / GitHub), horizon (short / long) and Hidden. Card actions: ↑ ↓ · Park · Snooze · Start (Jira only: pick up the ticket, §6.8) · Hand off ▾ (Jira only, §6.12) · Merge ▾ (PRs only; ends with Close without merging on the owner's own, §6.4) · Open link.

The top bar holds the app glyph and name, then the **Intake** and **Settings** tabs (Cmd/Ctrl+1 and Cmd/Ctrl+2); a **Work** tab may go between them later. On the right, **Terminal · N** appears while sessions run in the hidden terminal window. The app opens on Intake, and Intake and Settings get the window's full height. The terminal window has one tab per session, each with its status dot.

## 7. Tooling and repo layout (builder's defaults, stated)

- `electron-vite` (Vite for main, preload and renderer), TypeScript strict, React 18, Tailwind CSS.
- Vitest for unit and contract tests; Playwright's Electron mode for a single smoke test.
- ESLint + Prettier. `@electron/rebuild` for the native modules (`node-pty`, `better-sqlite3`).
- Layout:
  ```
  src/shared/            # domain + IPC contract types
  src/main/domain/       # interfaces, pure logic (orchestrator, merge, fallback ranking)
  src/main/infra/        # claude/, github/, sqlite/, pty/, agents/, settings/
  src/main/ipc/          # handlers, thin
  src/main/composition.ts
  src/preload/index.ts
  src/renderer/          # React app: shell/ (top bar), features/intake, terminals, settings
  resources/agents/      # the agent files the app runs; the owner edits them here
  ```

## 8. Error handling and testing

- Each source gets a 90 s timeout and an AbortSignal. A failed source shows an error chip with details; Intake still ranks the other sources.
- Agent output that fails zod validation is retried once with the validation error included, then reported as a source error.
- Tests: domain services with fakes (orchestrator, feedback application, fallback ranking, item merge), contract tests for each `ItemSource`, a parser test for agent files, and an Electron smoke test (app launches, Intake renders, a terminal echoes in the terminal window).

## 9. Infrastructure and distribution

- `electron-builder` targets: macOS `.dmg` (arm64 + x64), Windows NSIS `.exe` (x64), Linux AppImage + `.deb` (x64).
- **No CI pipelines** (owner's call: they cost money). Distribution is local: `make publish` on the owner's Mac builds every installer into `dist/`. macOS builds natively. Windows is cross-built from macOS using the bundled win32 prebuilds and no Wine. Linux builds inside a local Docker container, because node-pty ships no Linux prebuild. `make check` runs typecheck, lint and tests locally.
- Runtime prerequisites: none for the app itself. Claude features need Claude Code logged in (or an API key in Settings); GitHub needs `gh` logged in. Settings shows a prerequisites checklist with fix-it hints.
- App icon: `node scripts/render-icon.mjs` renders the owner's glyph (`resources/icon.svg`) on a light sage plate into `build/icon.png` (electron-builder makes the `.icns` and `.ico`) and `resources/icon.png` (the Dock in dev runs, the window on Windows and Linux).
- Later (not v1): code signing, macOS notarization, `electron-updater` auto-update.

## 10. Decided by the owner

- Standalone desktop app for macOS, Windows and Linux.
- No CI pipelines; local `make publish` builds every target.
- Electron (on recommendation).
- SOLID principles throughout.
- Sources: GitHub, Jira, Slack. Claude Code is the engine only, not a source of items.
- A prioritized list, Intake, bumping up and down with reasons that feed the agent, terminal panes for apps and Claude sessions, and a customizable sub-agent folder.
- Local Park and Snooze (§6.6a). More integrations get added over time.
- Sessions with status, hand-offs, alerts, park, ready-to-pick-up and free auto-refresh. Ship it is deferred to v2 (builder's call while the owner's answer is pending).
- Merge PRs from Sagelight, and list the approvers on approved PRs (asked 2026-12-07).
- Focus modes (Features, Support, On-Call); on-call Slack channels and team alerts from Datadog and Sentry, set in Settings (asked 2026-12-07, §6.14).
- The owner's glyph as the app icon, and an Orchid theme, purple and green and easy on the eyes, beside Default, Fantasy and Future (asked 2026-12-07).
- Close PRs without merging; Features puts current-sprint work first; Slack review requests in #gg-devs count as Support; approvals from `wott-pr-approver` do not make a PR ready to merge; any group collapses, and the owner's open PRs rank higher instead of having a group (asked 2026-12-07, §6.4, §6.14).
- Inbox is now **Intake**, in the UI and in the code. A top bar with the Intake and Settings tabs replaces the sidebar; the Agents and Preferences views and the sessions list are gone for now, and a Work tab may come between Intake and Settings. The owner edits agents in the repo (`resources/agents`), and the app runs those files (asked 2026-12-07, §6.7, §6.10, §6.11).
- The terminal leaves the main window for a window of its own. **Start** appears on Jira tickets only and runs the owner's `/personal_scripts:pick-up-ticket` skill with the ticket key there; other kinds lose Start and Hand off until a Work tab exists, and Jira keeps Investigate. "The terminal" is Sagelight's own xterm.js view, not an outside terminal app (asked 2026-12-07, §6.8, §6.10, §6.12).

## 11. Builder's calls (owner may override)

- GitHub comes through `gh` rather than MCP.
- v1 is read-only toward external systems, except merging a PR and closing the owner's own PR, each a click plus an inline confirm (§6.4). Close is offered only on the owner's own PRs.
- Bumps are guidance for the agent, not permanent pins.
- The agent catalog reads `resources/agents` on every use instead of caching or watching it: a few small files per Claude run, and an edit can never be missed.
- If the connector spike fails, ship GitHub first; Jira and Slack show "needs setup" and accept local MCP config (§6.4).
- The workspace map plus a remembered folder picker for Start and hand-offs (§6.8).
- Start keeps the `--disallowedTools` list every session gets, so the pick-up skill cannot `git commit`, `git push` or write to GitHub PRs from that session; the owner may lift it for Start. Start shows on every Jira item, not only ready-to-pick-up ones (§6.8).
- Review it and Try to get checks passing are removed outright, with their briefs, flags and worktree code, rather than hidden (§6.12).
- The terminal window is created hidden on first use and closing it hides it, so a hidden window never ends a session. Closing the main window quits on Windows and Linux, since the hidden terminal window would otherwise keep the app running (§6.8).
- Park returns an item when its source fingerprint changes. Park reasons also count as feedback.
- Main keeps recording past sessions, and the session manager keeps resume, for when sessions come back; only the IPC and the UI for them are gone (§6.11).
- Claude scouts and ranking default to manual refresh because each run uses Claude plan limits (or money, with an API key); GitHub auto-refreshes every 5 minutes.
- Source scopes in §6.4, model defaults in §6.5, and everything in §7.

## 12. Left to the builder

Visual styling, component library choices, exact prompts, SQLite schema details and IPC channel names.
