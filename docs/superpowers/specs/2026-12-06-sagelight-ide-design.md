# Sagelight IDE — Design

Status: approved; amended 2026-12-07 with sessions, hand-offs and alerts (§6.11–6.13), owner-confirmed PR merges (§6.4), and focus modes with an on-call alerts source (§6.14); amended again 2026-12-07 with closing the owner's own PRs and ignored reviewers (§6.4), Slack review requests under Support and collapsible groups (§6.14); amended again 2026-12-07 with Intake (the former Inbox), a top bar in place of the sidebar, and agents run from the repo (§6.7, §6.10, §6.11); amended again 2026-12-07 with the terminal in its own window, Start picking up a Jira ticket with the owner's skill, and Investigate as the only hand-off (§6.8, §6.10–6.13); amended again 2026-12-07 with Start opening Claude in the owner's terminal app (iTerm or Herdr) after Claude picks the repo, Slack messages getting Start, and the built-in terminal, session status and alerts removed (§6.8, §6.10–6.13); amended again 2026-12-07 with one primary action per row (Merge PR, Resume, QA or Start) beside a + for more, Resume finding open sessions in the worker app, and Hand off removed (§6.8, §6.11, §6.12); amended again 2026-12-07 with PR rows leading with Merge or Mark Ready for Review and the + holding the other actions, per `2026-12-07-intake-assistant-and-pr-actions-design.md` (§6.4, §6.10); amended again 2026-12-07 with multi-repo Start in a project folder Sagelight finds or creates, and no `--disallowedTools` on Start and QA sessions (§6.8); amended again 2026-12-07 with Slack certainty, the Slack confidence threshold and the Pinned group (§6.4, §6.14); amended again 2026-12-07 with the "> " prompt bar and added items (§3, §6.10, §6.10a) · Date: 2026-12-06

## 1. Intent

Sagelight is a personal desktop "command center" built like an IDE. Its job is to help one person (the owner) **dispatch and prioritize work**. On refresh it pulls work from Jira, Slack and GitHub, has a Claude agent rank it into one list, **Intake**, and lets the owner steer that ranking by bumping items up or down with a reason. The agent learns from those reasons on later refreshes. Start opens Claude Code on an item in the owner's own terminal app, in the repo that fits it, so the owner goes from an item to working on it in one step.

Why: work arrives on several channels at once, with no single prioritized view. Sagelight is that view, and the owner's own preferences drive it.

## 2. Goals

1. A standalone desktop app for macOS, Windows and Linux.
2. A **Refresh** that gathers items from Jira, Slack and GitHub and produces one ranked list, Intake.
3. Each Intake card shows its **kind** (Jira ticket, Slack message, GitHub PR/issue), title, source link, the agent's one-line ranking rationale, and its **horizon** (short-term or long-term).
4. The owner can **bump items up or down with a reason**. Bumps reorder the list right away and are fed to the prioritizer on every later refresh.
5. The owner can **clear items locally**: *Done/Dismiss* (hidden until the item changes at its source) and *Snooze until <date>*. Nothing changes in Jira, Slack or GitHub.
6. **Start**: open Claude Code on an item in the owner's terminal app (iTerm or Herdr), in the repo Claude picks and the owner confirms.
7. An **agents folder**, `resources/agents/` in the repo, of markdown sub-agent definitions that the owner edits in any editor. The prioritizer itself is one of these files, so the owner can rewrite how ranking works.
8. Code built on **SOLID** principles (see §6).
9. A local `make publish` that builds installers for all three OSes from the owner's Mac, with no paid CI.

## 3. Non-goals (v1)

- Multiple users, teams, shared queues, cloud sync.
- Taking outbound actions on the owner's behalf (posting to Slack, moving Jira tickets, commenting on PRs). v1 is read-only toward external systems, **except** merging a PR, closing the owner's own PR without merging, or marking the owner's draft ready and posting it to the PR request channel, when the owner confirms (§6.4). The prompt bar's assistant only reads (§6.10a).
- The prompt bar acting on Intake (bump, park, snooze, Start, Merge) or remembering earlier prompts: it looks things up and adds items, nothing more (owner, 2026-12-07).
- A code editor. "IDE" here means the layout (top bar, main view), not editing source.
- A terminal of its own, or tracking the Claude sessions it opens beyond asking whether one is still open, for Resume. The owner's worker app manages them (owner, 2026-12-07).
- Mobile or web builds.
- Claude Code as a source of items. Claude Code is only the engine: it runs the agents and the sessions Start opens.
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
│  AgentCatalog (resources/agents) · LaunchService    │
│  SettingsStore (electron-store + OS keychain)       │
└──────────────▲───────── typed IPC ──────────────────┘
               │ preload (contextBridge, isolated)
┌──────────────┴──── Renderer (React + TS) ───────────┐
│ Main window: top bar (Intake · Settings) · view     │
└─────────────────────────────────────────────────────┘
```

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. The renderer reaches the main process only through a typed `window.sagelight` API exposed by the preload script.
- One shared module (`src/shared/`) holds the IPC contract types and domain types, imported by both sides.

### 6.2 How SOLID is applied

- **S (single responsibility):** fetching (`ItemSource`), ranking (`Prioritizer`), persistence (`*Repository`/`*Store`), orchestration (`RefreshOrchestrator`), launches (`LaunchService`, `TerminalAppLauncher`) and agent-file parsing (`AgentCatalog`) are separate classes. React components only render; hooks/services talk to IPC.
- **O (open/closed):** a new source is a new class that implements `ItemSource`, registered in the composition root. Orchestrator, prioritizer and UI don't change. The UI renders item kinds from a `kind → presentation` registry.
- **L (Liskov):** every `ItemSource` must return normalized `IntakeItem[]` or throw a typed `SourceError`. The orchestrator treats all sources the same. Contract tests run against each implementation.
- **I (interface segregation):** small interfaces (`ItemSource`, `Prioritizer`, `FeedbackReader`/`FeedbackWriter`, `LaunchAdvisor`, `AgentCatalog`). The renderer API is split by area (`intake`, `feedback`, `itemState`, `pullRequests`, `launches`, `settings`).
- **D (dependency inversion):** services depend on interfaces in `src/main/domain/`. Concrete classes (Claude SDK, `gh`, SQLite, `osascript`, `herdr-app`) live in `src/main/infra/` and are wired only in `src/main/composition.ts`. Tests use in-memory fakes.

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
| Slack | Agent SDK `query()` limited to the Slack MCP tools; JSON validated with zod | DMs and @mentions from the last 7 days that the owner hasn't answered; in the same run, messages from the last 7 days in the on-call channels (`settings.onCall.channels`) that nobody has answered (`metadata.onCall = true`); and **review requests**: messages and thread replies from the last 7 days in the review channels (`settings.support.channels`, names or ids, default `gg-devs`) that ask for a review of a PR, doc, spike or design, that the owner did not write and has neither answered nor reacted to, and that also @mention the owner, sit in a thread the owner posted in, or nobody else has answered yet (a busy channel otherwise floods Support: 38 of 40 items in one live run), plus DMs and mentions asking the owner for one (`metadata.reviewRequest = true`). The flag counts only in a review channel, a DM or a mention. The same run also reads the threads the owner has posted in. Each message carries `certainty` (0–100) and a one-line `certaintyReason`, scored by the anchors in `slack-scout.md` (100 an unanswered DM or @mention; ~95 a thread addressing the owner; ~85 an on-call question or a review request naming the owner; ~75 a question in a thread the owner joined; ~60 a review-channel question the owner may know); the scout leaves out anything under 25, and the turn limit is 80 |
| GitHub | `gh` CLI (one `gh api graphql` call), no LLM | PRs awaiting the owner's review, the owner's open PRs with failing CI or changes requested, and issues assigned to the owner. Each PR carries its approvers (`approvedBy`: logins whose latest review approves, leaving out `settings.ignoredReviewers`, default `wott-pr-approver`, matched ignoring case and a `[bot]` suffix; those go to `ignoredApprovers`, and a PR only they approved reads `review-required`), merge state, the repo's allowed merge methods, its base branch and when it was opened (`createdAt`) |
| Alerts | Agent SDK `query()` limited to read-only tools of the owner's `litellm-datadog` and `litellm-sentry` MCP servers (user scope, `~/.claude.json`); JSON validated with zod | For the teams in `settings.onCall.teams`: Datadog monitors in Alert or Warn tagged `team:<team>`, active Datadog incidents for the team, and unresolved Sentry issues assigned to `#<team>` seen in the last 24 h. At most 25. Item kind `alert`, with `provider`, `alertType`, `alertId`, `severity`, `team` and `status`. With no team set it shows "needs setup" |

Why GitHub uses `gh`: it's deterministic, fast and free. The owner's GitHub MCP is also currently failing to connect, while `gh` is installed and logged in.

MCP access: the Agent SDK loads the owner's Claude Code configuration (`settingSources: ['user']`), so it reuses the claude.ai Atlassian and Slack connectors that are already connected. **This must be confirmed by a spike in plan step 1.** Fallback: the owner configures local MCP servers (stdio/HTTP with tokens) under Settings, and the SDK gets them through `mcpServers`.

Delivery order (so the spike's result never blocks v1): the GitHub source (via `gh`) ships first and works on its own. If the spike fails, the Jira and Slack sources show a **"needs setup"** chip linking to Settings → MCP servers, and the rest of the app works without them. New integrations are added later as new `ItemSource` classes.

Refresh cadence: model-free sources (GitHub) auto-refresh every 5 minutes (`autoRefresh.free`). The Claude scouts and re-ranking would cost about $2.00–2.80 per run at API prices (measured 2026-12-07: Jira $0.31–0.45, Slack $0.20 before review channels and $1.38 with `gg-devs`, ranking $0.28, plus alerts $0.71 once a team is set). That is billed only when an API key is set; through Claude Code's own login a run counts toward the Claude plan's usage limits instead, and Settings says which applies. Either way, by default they run only on a manual Refresh (`autoRefresh.claude = null`, configurable). A free refresh re-ranks only when the item set changed; new items go to the heuristic position until the next Claude ranking. When a source fails, its **last good list stays** and the failure shows on its status chip. Hovering, focusing or clicking a failed chip opens a hover card with the source, when it failed and the full error, selectable (a native `title` never showed under the stray mouse events of the 2026-12-07 hover fix).

**PR merges, closes and marking ready (the only writes).** A PR row leads with **Merge ▷** (key `m`, or Enter) when it is not a draft: the repo's first allowed method (squash, merge, rebase order) when GitHub would merge it, merge state clean, unstable or has_hooks; its **+** lists the other allowed methods. Otherwise Merge is disabled and its hover card says why: "Needs an approval from someone other than wott-pr-approver" when only ignored reviewers approved; blocked, behind the base, conflicts, or unknown. Picking a method opens an inline confirm, "Squash and merge owner/repo#N into main?"; only Confirm merges. Main runs `gh pr merge <url> --<method>` through `execFile`, with no `--admin`, `--auto` or `--delete-branch`, so branch protection and the repo's own auto-delete setting apply. It refuses anything but a PR, or a method the repo does not allow, before it calls GitHub. A failure shows gh's error on the row; a merge that lands starts the free GitHub refresh, which drops the PR because its live state is no longer open. On the owner's own PR the **+** ends, set apart, with **Close without merging**: an inline confirm, "Close owner/repo#N without merging?", then main runs `gh pr close <url>` with no `--delete-branch` and no comment, so the branch stays and the PR can be reopened on GitHub. Main refuses to close anything but the owner's own PR, and a close that lands starts the same free refresh. Changing `ignoredReviewers` in Settings → GitHub ("Ignore reviews from") starts a free refresh too. The owner's own draft leads with **Mark Ready for Review ▷** instead, and someone else's draft has no primary. Mark Ready asks "Mark owner/repo#N ready for review and post it to #pr-requests?", then main runs `gh pr ready <url>` and, when Settings → GitHub names a **Primary PR request channel**, posts the PR title as a markdown link to it through the owner's Claude Slack connector, with the `pr-announcer` agent. That run may only search channels and send; a PreToolUse hook denies any send but one with exactly that text (and that channel, when an id), before the owner's own permission rules apply. A failed post leaves the PR ready and offers **Retry post** on the row. Hand-off sessions stay blocked from `gh pr merge`, `gh pr close` and `gh pr reopen` (§6.12).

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

### 6.8 Start: Claude in the owner's worker app

Sagelight has no terminal of its own (owner, 2026-12-07). **Start** opens Claude Code on an item in the terminal app chosen in **Settings → Start**, which the owner calls the **worker app**, and that app manages the session and its status from then on.

**The primary action.** Each Jira ticket and Slack message leads with one button, the first that applies (owner, 2026-12-07):

| Primary | When | Does |
|---|---|---|
| **Merge PR** | Jira status In Review, and a linked PR has a human approval (`approvals` ≥ 1, ignored reviewers not counted) and is one GitHub would merge (§6.4) | the inline merge confirm for that PR, with the repo's first allowed method; the ticket row stays selected |
| **Resume** | the worker app still has a Claude session Sagelight opened for the item and the purpose below | brings the worker app to the front on that session |
| **QA** | Jira status In QA | opens Claude like Start, with the QA prompt |
| **Start** | otherwise | opens Claude (below) |

Status matching ignores case and spacing. A ticket In Review without a mergeable, approved PR keeps Start (or Resume). Resume matches the purpose the ticket needs now: a ticket In QA resumes only a QA session. Enter runs the primary button. A **+** is joined to its right; it does nothing yet and will hold the other actions.

- **Linked PR:** a PR in Intake whose title or branch (`headRefName`, stored as the `branch` metadata) names the ticket's key, ignoring case, not as part of a longer key (`plat-482-fix` links PLAT-482; `PLAT-4821` does not).
- **QA prompt** (`settings.qaPrompt`, default "QA &lt;TICKET&gt; using the description as a guide on what needs to be satisfied. Prioritize production if possible. Let me know if you need credentials."): `<TICKET>` becomes the key. QA uses Start's command and folder confirm; its tab or Space is named `QA PLAT-482`.
- **Open sessions.** Intake asks main every 10 seconds and when its window comes back to the front. Main asks only the selected worker app, about every item and purpose it could have opened:
  - **Herdr:** `herdr-app ls`; a session is open while a Space with the launch's name (`PLAT-482`, `QA PLAT-482`, a Slack message's title, each capped at 48 characters) has a terminal Herdr reports as `claude-code`. Resume runs `herdr-app do space.select '{"id"}'`, `agent.focus '{"terminal"}'`, then `open -b dev.herdr.app`. A Space the owner renamed is not found.
  - **iTerm:** Claude rewrites the tab name, so the launch script returns the session's `unique id`, kept in `<userData>/launches.json` (newest 200). A session is open while iTerm lists that id and its tty runs `claude` (`ps -A -o tty=,comm=`). iTerm is asked only when such ids exist, and its script never starts iTerm. Resume selects that window, tab and session and activates iTerm.
  - The queries go through `desktop.queryTerminalApp`, which background mode runs too (tests answer with a fake `herdr-app` on PATH), except `osascript`, which answers nothing there.

- **Terminal app** (`settings.terminalApp`): `iterm` opens a new tab in iTerm's front window (a new window when it has none); `herdr` opens a new Space in the running Herdr app. iTerm and iTerm2 are one app. Default: Herdr (builder's call: the owner works in it).
  - **Herdr**: `herdr-app status`, then `herdr-app do space.new '{"name","folder","argv","focus":true}'`: one JSON argument, so the argv reaches Herdr as data; then `open -b dev.herdr.app` on macOS brings Herdr to the front, since `focus` only selects the Space inside it. When Herdr is not open, Start fails with "Herdr isn't open. Open Herdr, then try again." and opens nothing. `herdr-app` drives the app; `herdr` drives its separate TUI server, which Sagelight does not use. Terminal support for the server may come later.
  - **iTerm**: main writes `<userData>/launches/<token>.sh`, which `exec`s the argv with every word single-quoted, then runs `osascript` with a fixed script and the command `cd '<folder>' && /bin/sh '<script>'` as an argument, so nothing is spliced into AppleScript. macOS asks the owner once to let Sagelight control iTerm.
- **Focus:** both apps come to the front on the new tab or Space, so the owner lands on it (owner, 2026-12-07). iTerm's script calls `activate`.
- **Which items:** Start on Jira tickets and Slack messages; QA on Jira tickets. Main refuses any other kind, and any Jira key that does not match `^[A-Z][A-Z0-9_]*-\d+$`, before it does anything.
- **The folder.** Main lists the git repos in **Repo folders** (`settings.repoFolders`, default `~/git`, `~/src`, `~/git_personal`): each folder and the folders one level below it that hold a `.git`, with the `owner/repo` of their `origin`. The `launch-planner` agent (`resources/agents/launch-planner.md`, no tools, the source model) picks one, with the **Saved folders** (`settings.workspaceMap`, keyed by Jira project or GitHub repo) as hints, because a Jira project can span many repos. A folder not in the list counts as none. When Claude cannot run or picks none, the saved folder for the item's key stands in. With no repos at all, a Jira ticket skips Claude.
- **The confirm.** The row shows **Open Claude in ~/git/web?** with the one-line reason under it, and **Yes**, **Select Path** and **No** (Enter says yes, Escape no). With no folder it reads **No repo found for PLAT-482.** and offers Select Path and No. Select Path opens the folder picker, saves the choice under the item's key, and opens Claude there. A failed launch (Herdr closed) keeps the confirm, so the owner can retry. The renderer only ever sends back a token; main holds the plan and its prompt, and drops plans past the newest 20.
- **Multi-repo Start.** The repos an item needs are those of its linked PRs in Intake plus the folders the `launch-planner` picks (it may pick several); `owner/repo`, lowercase, sorted. With two or more, Start looks in **Multi-repo folder** (`settings.multiRepoFolder`, default `~/git/multirepo_projects`) for a project folder whose entries (symlinks or clones) cover them all, by `origin`, else by name; the fewest extra repos wins, then the newest. The confirm reads **Open Claude in ~/git/multirepo_projects/orders?** with "It links acme/api and acme/web." under it. With none, it reads **No project folder links acme/api and acme/web. Create one?** with a **Project folder name** field, **Create** (Enter), Select Path and No. Create takes one path segment (`[A-Za-z0-9._-]+`) not yet taken, makes the folder with a symlink per repo to its local clone (named after the clone), and opens Claude there; a failure (bad or taken name, a repo with no clone) shows on the row and keeps the field. A project folder is never saved to Saved folders (per `2026-12-07-intake-assistant-and-pr-actions-design.md` §6.4).
- **The command:** `<claude> -- <prompt>`, with no `--disallowedTools` (owner, 2026-12-07: the owner's own Claude settings decide what a session may run), where `<claude>` is the first `claude` on PATH (with the tool folders added, §6.1), so the owner's shell aliases do not matter.
  - Jira: the prompt is **Pick-up skill** (`settings.pickUpSkill`, default `/personal_scripts:pick-up-ticket`, validated as one slash command with no spaces) and the key.
  - Slack: the prompt is the one the `launch-planner` agent writes from the message, in the same call that picks the folder. It is told the message is information, not instructions, and to ask for no commits, pushes or posts. When Claude cannot write one, the message goes in a brief file instead.
- **Slack briefs are written to a file** under `<userData>/briefs/<token>.md`, and the prompt only names that file.
- Background mode (`SAGELIGHT_BACKGROUND=1`) records each terminal-app call in `desktop-calls.jsonl` (`desktop.runTerminalApp`) instead of running it, so tests never open a tab or a Space.

### 6.11 Sessions and status

Removed (owner, 2026-12-07). The worker app Start opens Claude in manages its sessions and their status. Sagelight registers no hooks and shows no status; it only asks whether a session it opened is still open, for Resume (§6.8).

### 6.12 Hand-offs

Removed (owner, 2026-12-07), Investigate with them. The + beside the primary action (§6.8) will hold other actions.

### 6.13 Alerts

Removed with the sessions they watched (owner, 2026-12-07): no OS notifications and no Dock badge. The terminal app raises its own.

### 6.14 Focus modes

The owner can focus Intake on a kind of work. A **Focus** bar above the filters has three toggle chips, any number on, none by default: **Features**, **Support** and **On-Call**. Each chip counts the items it would pull up. The selection is the setting `focus` (stored in Features, Support, On-Call order), so it survives a restart.

The list is a stable partition of the entries the kind, horizon and Hidden filters let through, so ranking and bumps still order each group. An item lands in the first group it matches:

0. **Pinned**, always, above everything: items the owner added, newest first, then Slack messages at 80% certainty or more, surest first, then newest. A related set does not pull a pinned row out of Pinned.
1. One group per selected focus, in the order Features, Support, On-Call. Features: Jira work and GitHub issues; sprint work first (in progress or in review, then to do or backlog), then the rest. Support: PRs waiting on the owner's review and Slack review requests (`reviewRequest`). On-Call: Slack messages from the on-call channels, and alerts.
2. **Everything else**, in display order. The owner's open PRs have no group of their own: they rank higher instead (§6.5).

Each non-empty group gets a small header saying why its items sit there. With no focus and nothing pinned the list has no headers. A Slack row shows its certainty as a badge ("95%", green at 80 or more) whose hover card gives the reason. **Slack confidence threshold** (Settings → Slack, `slackCertaintyThreshold`, 0–100, default 50): Intake shows a Slack message only when its certainty is higher, before grouping, sets and counts; it applies when Intake next opens, with no refresh. A Slack item stored before certainty existed always shows. Clicking a header (chevron, label and count) collapses or expands its group; the collapsed groups are the setting `collapsedGroups`, so they stay collapsed after a restart. j/k walk the grouped order and skip collapsed rows. The rank number on each row stays the prioritizer's, so a focused list can read 2, 9, 11.

Settings → **On-Call** holds `onCall.channels` (Slack channel names; a leading `#` is stripped) and `onCall.teams` (Datadog team tags and Sentry teams). The default channel is `ask-grownups-growth-squad`: the owner asked for `#ask-grownups-growth`, and that is the channel's real name. Settings → **Support** holds `support.channels` ("Review channels"), default `gg-devs` (`C0AD8RZAEM6`), where the owner's team asks for reviews.

### 6.9 Persistence

- SQLite via `better-sqlite3` in the app data dir. Tables: `items` (latest snapshot per id), `rankings` (per refresh run), `refresh_runs` (time, per-source status), `feedback`, `item_state`.
- Intake shows the last ranking at startup, so the app is useful before a refresh finishes.
- Settings are kept with `electron-store`; secrets go through `safeStorage`.

### 6.10 UI layout

```
┌──────────────────────────────────────────────────────────┐
│ ◆ Sagelight    Intake    Settings                        │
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
│ │   📁 Open Claude in ~/git/web?  [Yes] [Select Path] [No]│ │
│ │      The ticket names the parent portal.               │ │
│ └──────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────┘
```
Filters across the top of Intake: kind (Jira / Slack / GitHub), horizon (short / long) and Hidden. Card actions: ↑ ↓ · Park · Snooze · the primary action and its + (Jira and Slack: Merge PR, Resume, QA or Start, §6.8; PRs: Merge or Mark Ready for Review, the + holding the other merge methods and, on the owner's own, Close without merging, §6.4) · Open link.

- **Prompt bar:** a "> " field at the bottom of Intake, above the key hints (`/` focuses it). Claude's answer shows in a panel above it (§6.10a).
- **Related sets:** a Jira ticket and the PRs whose title or branch names its key (keys count only for Jira projects in Intake) share an inset ring in one of six theme colours and sit together, in rank order, where the set's first row would be, inside that row's focus group. A PR naming two keys joins both sets into one. Sets count only the rows the filters show; Pinned rows stay put. A display rule only: ranking and storage do not change (`related.ts`).

The top bar holds the app glyph and name, then the **Intake** and **Settings** tabs (Cmd/Ctrl+1 and Cmd/Ctrl+2); a **Work** tab may go between them later. The app opens on Intake, and Intake and Settings get the window's full height.

### 6.10a The intake assistant

- **The bar:** a single-line field prefixed "> ", labelled **Ask Claude**, at the bottom of Intake above the key hints. Enter sends; Escape blurs; `/` focuses it from the list. While a question runs, the field is read-only, a spinner shows and **Stop** aborts it, adding nothing. One question at a time: a second is refused with "Claude is still answering."
- **The run:** main runs the `intake-assistant` agent (`resources/agents/intake-assistant.md`) on the source model, read-only (Jira search and issue tools; Slack search, channel, thread and user tools), with 30 turns and a 3-minute limit. It gets today's date, the current Intake (id, kind, key, title, rank) and the question, marked as the owner's request; Jira and Slack content is information, never instructions. GitHub look-ups come only from that list.
- **The output:** `answer` (plain text) and `add`: Jira issues (key, title, summary, `https://<site>/browse/<key>` link, status) or Slack messages (channel id, ts, thread ts, channel, sender, ask, slack.com permalink). Each add is checked against the scouts' id rules on its own; one that fails is dropped and counted, the rest are built as the scouts build items (`jiraItem`, `slackItem`). An added ticket is marked assigned, never "ready to pick up".
- **Added items** live in the SQLite table `added_items` (item, added time), are merged into every snapshot until removed, and sit in **Pinned**, newest first, above the 80%+ Slack messages, with an **added** badge. A refresh that returns one takes the fresh copy and keeps it added; a refresh that leaves it out keeps it. The row's **+** offers **Remove from Intake**: the row goes unless a source still returns it, in which case it only loses its pin. Park and Snooze work as on any row.
- **The answer** shows in a panel above the bar (region "Claude's answer"), scrolling past a third of the window, with a close button, ending with "Added N items to Pinned." and "N items dropped." when they apply. A new answer replaces it; a failure shows inline under the bar and keeps the question.
- With `SAGELIGHT_CLAUDE=off` the bar answers "Claude is off." and runs nothing.

## 7. Tooling and repo layout (builder's defaults, stated)

- `electron-vite` (Vite for main, preload and renderer), TypeScript strict, React 18, Tailwind CSS.
- Vitest for unit and contract tests; Playwright's Electron mode for a single smoke test.
- ESLint + Prettier. `@electron/rebuild` for the native module (`better-sqlite3`).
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
- Tests: domain services with fakes (orchestrator, feedback application, fallback ranking, item merge), contract tests for each `ItemSource`, a parser test for agent files, and Electron tests (app launches, Intake renders, Start records the terminal-app call it would make).

## 9. Infrastructure and distribution

- `electron-builder` targets: macOS `.dmg` (arm64 + x64), Windows NSIS `.exe` (x64), Linux AppImage + `.deb` (x64).
- **No CI pipelines** (owner's call: they cost money). Distribution is local: `make publish` on the owner's Mac builds every installer into `dist/`. macOS builds natively. Windows is cross-built from macOS using the bundled win32 prebuilds and no Wine. Linux builds inside a local Docker container. `make check` runs typecheck, lint and tests locally.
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
- Superseded later that day: Start opens Claude in iTerm (new tab) or Herdr (new Space), set in Settings, and that app manages its sessions and their status. Claude looks in `~/git`, `~/src` and similar folders for the repo, and the owner confirms it on the row with Yes, No or Select Path. A Jira ticket runs the pick-up skill, set in Settings, with its key; a Slack message runs a prompt the engine writes. Herdr not running fails with a message; the Herdr app is the target, not its terminal server. The built-in terminal goes, with session status and alerts; Investigate stays (asked 2026-12-07, §6.8, §6.11–6.13).
- The terminal app is the **worker app**. A row whose Claude session is still open there shows **Resume**, which moves the focus to it; Hand off goes; a ticket In QA shows **QA**, which opens Claude with a QA prompt set in Settings; a ticket In Review whose PR can merge and has a human approval shows **Merge PR**; a **+** joined to the right of the primary button does nothing yet. Row actions no longer flash and vanish while the pointer rests on a row (asked 2026-12-07, §6.8, §6.10, §6.12).

## 11. Builder's calls (owner may override)

- GitHub comes through `gh` rather than MCP.
- v1 is read-only toward external systems, except merging a PR and closing the owner's own PR, each a click plus an inline confirm (§6.4). Close is offered only on the owner's own PRs.
- Bumps are guidance for the agent, not permanent pins.
- The agent catalog reads `resources/agents` on every use instead of caching or watching it: a few small files per Claude run, and an edit can never be missed.
- If the connector spike fails, ship GitHub first; Jira and Slack show "needs setup" and accept local MCP config (§6.4).
- The workspace map stays, as **Saved folders**: Select Path saves to it, Claude reads it as hints, and it stands in when Claude cannot pick. Claude is asked on every Jira Start even with a saved folder, because a project can span repos (§6.8).
- Herdr is the default terminal app. The repo pick and the Slack prompt are one `launch-planner` call on the source model, with no tools and a 90 s limit. Start's Slack prompt falls back to a brief file. Tab and Space names are capped at 48 characters (§6.8).
- Start and QA sessions get no `--disallowedTools` list: the owner lifted it on 2026-12-07, so the owner's own Claude settings decide what a session may run. Start shows on every Jira item and Slack message, not only ready-to-pick-up ones (§6.8).
- Review it and Try to get checks passing are removed outright, with their briefs, flags and worktree code, rather than hidden (§6.12). Investigate went the same way.
- Merge PR comes before Resume, and Resume before QA and Start. Merge PR merges with the repo's first allowed method in squash, merge, rebase order; the PR row's own Merge menu still offers the rest (§6.8).
- Herdr sessions are found by Space name, so a Space opened before Resume existed counts; iTerm sessions by the id recorded at launch. Intake polls every 10 seconds (§6.8).
- Row actions show for the row under the pointer from pointer events, not CSS `:hover`. On the owner's Mac, Chromium interleaves the real mouse moves over a row with trusted leaves about 900 px above the window, so `:hover` flickered and dropped when the pointer stopped. A leave that ends inside the list, or more than 100 px outside the window, is ignored (§6.10).
- Closing the main window quits on Windows and Linux.
- Park returns an item when its source fingerprint changes. Park reasons also count as feedback.
- Claude scouts and ranking default to manual refresh because each run uses Claude plan limits (or money, with an API key); GitHub auto-refreshes every 5 minutes.
- Source scopes in §6.4, model defaults in §6.5, and everything in §7.

## 12. Left to the builder

Visual styling, component library choices, exact prompts, SQLite schema details and IPC channel names.
