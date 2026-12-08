# Intake assistant, PR actions, related sets and multi-repo Start: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the six approved changes: failed-sync hover, PR primary actions with Mark Ready, related sets,
multi-repo Start, Slack certainty with a Pinned group, and the "> " prompt bar.

**Architecture:** Electron main/preload/renderer with typed IPC (`src/shared/ipc.ts`), zod at every boundary, ports in
`src/main/domain/ports.ts`, wiring in `src/main/composition.ts`, agents as files in `resources/agents/`. Display rules
(sets, Pinned, primary actions) are pure renderer selectors; writes and Claude runs live in main.

**Tech Stack:** TypeScript strict, React 18, Tailwind v4, zod, better-sqlite3, Claude Agent SDK, Vitest, Playwright
`_electron`.

**Spec:** `docs/superpowers/specs/2026-12-07-intake-assistant-and-pr-actions-design.md` (read it with this plan).

## Global Constraints

- Node via `source "${NVM_DIR:-$HOME/.nvm}/nvm.sh" && nvm use` before any npm/npx command (system Node fails Vitest).
- Every task ends green on `npm run lint`, `npm run typecheck`, `npx vitest run`, and its own e2e spec
  (`npx electron-vite build && npx playwright test tests/e2e/<spec>`).
- Tests never post, merge, open a terminal app or take focus: background mode (`SAGELIGHT_BACKGROUND=1`, the Playwright
  default), `SAGELIGHT_CLAUDE=off`, the sandbox fakes in `playwright.config.ts`. No headed browser, no visible app.
- External writes only after a click plus an inline confirm: merge, close (owner's PRs only), mark ready + one Slack post.
- No invented items: every Jira/Slack item keeps the scouts' id rules (`JIRA_KEY`, Slack `channelId` and `ts` regexes).
- Settings: `prRequestChannel` (label "Primary PR request channel", Settings → GitHub, default `''`);
  `multiRepoFolder` (Settings → Start, default `~/git/multirepo_projects`).
- Slack post text: `[PR title](PR url)` (the connector's send tool takes standard markdown), with `\`, `[` and `]` in
  the title escaped with a backslash.
- Certainty: 0–100; the scout omits under 25; Intake shows a Slack item only when certainty > `slackCertaintyThreshold`
  ("Slack confidence threshold", Settings → Slack, default 50; items without certainty always show); 80 or more goes
  to Pinned.
- Commit at the end of each task on `main` with a conventional message; no `Co-Authored-By` line; never push unless the
  owner asks.
- Prose (comments, UI copy, docs) follows the repo's style: short, active, no filler.

## Review Focus

1. **The Slack tool gate:** the announcer must be unable to post anything but the exact text Sagelight built. If the SDK
   ignores `canUseTool` under the runner's settings, Claude could post freely. Pinned by Task 4's runner test.
2. **An added item that a later refresh also returns:** one row, still pinned, fresh copy wins. Pinned by Task 13.
3. **Branch names that look like keys** (`fix-123-login`): no false related sets or Merge PR links. Pinned by Task 6.
4. **Creating a project folder:** a bad name, an existing name, or a repo with no local clone must fail with a message
   and leave nothing half-made on disk. Pinned by Task 8.
5. **Stopping the prompt bar mid-run, or asking while a refresh runs:** nothing partial is added; the refresh is
   unaffected. Pinned by Task 14.

---

## Part 1: Failed-sync hover

### Task 1: Hover card for source chips

**Files:**
- Create: `src/renderer/ui/pointer.ts` (move `inside` and `stray`/`STRAY_PX` out of `IntakeView.tsx`)
- Create: `src/renderer/ui/HoverCard.tsx`
- Modify: `src/renderer/features/intake/IntakeView.tsx` (import from `pointer.ts`)
- Modify: `src/renderer/features/intake/IntakeHeader.tsx` (`SourceChip`)
- Test: `tests/e2e/intake.spec.ts`

**Interfaces:**
- Produces: `isInside(element: Element, x: number, y: number): boolean`, `isStrayPointer(x: number, y: number):
  boolean` in `pointer.ts`.
- Produces: `HoverCard({ label, content, children }: { label: string; content: ReactNode; children: ReactElement })`.
  The child is the trigger (must be focusable). Opens on pointerenter, focus and click; closes on Escape, blur, click
  outside, and a pointerleave that is neither inside the card nor stray. The panel has `role="tooltip"` and the trigger
  gets `aria-describedby`.

- [ ] **Step 1: Write the failing e2e test** `'a failed source explains why on hover'`: seed a stored refresh whose
  `sources` JSON has `jira: { state: 'error', finishedAt: '2026-12-07T09:00:00.000Z', message: 'Jira MCP timed out
  after 90 s' }`; hover the Jira chip; expect `getByRole('tooltip')` to contain `Jira failed` and `Jira MCP timed out
  after 90 s`; press Escape and expect it hidden; focus the chip with Tab and expect it shown.
- [ ] **Step 2: Run it:** `npx electron-vite build && npx playwright test tests/e2e/intake.spec.ts -g "failed source"`.
  Expected: FAIL (no tooltip role).
- [ ] **Step 3: Implement** `pointer.ts`, `HoverCard`, and use it in `SourceChip` for `error` (text "Jira failed
  4 min ago" then the message, `selectable`) and `needs-setup` (the hint; the chip still opens Settings on click). Drop
  the native `title` on those chips. Other chips keep `title`.
- [ ] **Step 4: Run it again.** Expected: PASS. Then the full checks in Global Constraints.
- [ ] **Step 5: Ask the owner** to rest the pointer on a row button in the running dev app and say whether its native
  tooltip shows. If it does not, wrap the row buttons' tooltips in `HoverCard` too (same test style: hover a row's
  Park button, expect a tooltip `Park (p): hide until it changes`).
- [ ] **Step 6: Update docs:** design doc §6.4 (main doc) one line on the hover card; README needs nothing.
- [ ] **Step 7: Commit** `feat(intake): explain a failed sync in a hover card`.

## Part 2: PR primary actions

### Task 2: Primary actions on PR rows, and the + menu

**Files:**
- Modify: `src/renderer/features/intake/item-launch.ts`, `item-launch.test.ts`
- Modify: `src/renderer/features/intake/IntakeRow.tsx` (PrimaryButton, + menu), `RowPanels.tsx` (replace `MergeMenu`
  with `MoreMenu`), `IntakeView.tsx` (`m` key, primary dispatch)
- Test: `tests/e2e/pr-merge.spec.ts`

**Interfaces:**
- Produces (extends the union in `item-launch.ts`):
  ```ts
  export type PrimaryAction =
    | { kind: 'merge'; pr: IntakeItem; method: MergeMethod }   // ticket's linked PR, or the PR row itself
    | { kind: 'merge-blocked'; reason: string }               // PR row GitHub would refuse: disabled, reason on hover
    | { kind: 'mark-ready'; pr: IntakeItem }                  // the owner's own draft
    | { kind: 'resume'; purpose: LaunchPurpose }
    | { kind: 'launch'; purpose: LaunchPurpose };
  export type MoreAction = { type: 'merge'; method: MergeMethod } | { type: 'close' } | { type: 'remove' };
  export function moreActions(item: IntakeItem, primary: PrimaryAction | null, addedAt: IsoDate | null): MoreAction[];
  export function primaryPresentation(action: PrimaryAction, item: IntakeItem): { label: string; icon: IconName };
  ```
- Every primary button renders "Label ▷" (play icon after the label), matching Start; drop `iconAfter`. Labels: `Merge`
  (PR row), `Merge PR` (ticket row), `Mark Ready for Review`, `Resume`, `QA`, `Start`.
- `moreActions` on a PR row: the repo's allowed methods other than the primary's (only when not blocked), then `close`
  when `role === 'author'`. `remove` when `addedAt !== null` (Part 6 passes it; until then always `null`). The + is
  disabled with hover text "No other actions yet" when the list is empty.

- [ ] **Step 1: Write failing unit tests** in `item-launch.test.ts`:
  - `primaryAction` on a clean, approved PR with `mergeMethods: 'merge,squash'` → `{ kind: 'merge', pr, method:
    'squash' }`.
  - On `mergeState: 'dirty'` → `{ kind: 'merge-blocked', reason: 'Has conflicts' }`.
  - On `draft: true, role: 'author'` → `{ kind: 'mark-ready', pr }`; on `draft: true, role: 'review-requested'` →
    `null`.
  - `moreActions` for that clean PR with `role: 'author'` and `mergeMethods: 'squash,merge,rebase'` →
    `[{type:'merge',method:'merge'},{type:'merge',method:'rebase'},{type:'close'}]`; for a blocked PR by someone else
    → `[]`.
  - `primaryPresentation` labels for each kind, `'Merge'` vs `'Merge PR'` by `item.kind`.
- [ ] **Step 2: Run** `npx vitest run src/renderer/features/intake/item-launch.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the union, `moreActions`, `primaryPresentation`; in `IntakeRow` render `merge-blocked` as a
  disabled primary wrapped in `HoverCard` (Task 1) with the reason; the + opens `MoreMenu` (a `Popover` + `Menu` listing
  `MoreAction`s: "Squash and merge" etc. from `MERGE_METHOD_PRESENTATION`, "Close without merging" as danger, "Remove
  from Intake"). Picking merge/close opens the existing `pr-confirm` panel. Remove `MergeMenu` and `offersMerge` use
  from rows. `m` on a PR row runs the primary when it is `merge`.
- [ ] **Step 4: Update `tests/e2e/pr-merge.spec.ts`** to click `Merge` (primary) instead of the Merge ▾ menu, close via
  the + menu, and assert a blocked PR's Merge is disabled with its reason in the hover card. Run it. Expected: PASS.
- [ ] **Step 5: Full checks; re-shoot** `node src/renderer/dev/screenshots.mjs intake intake-merge-pr-confirm`.
- [ ] **Step 6: Commit** `feat(intake): lead PR rows with Merge, other methods and Close under +`.

### Task 3: Mark ready and announce, main side

**Files:**
- Modify: `src/main/domain/pull-requests.ts`, `pull-requests.test.ts`
- Modify: `src/main/domain/ports.ts` (`PullRequestActions.markReady`, new `PrAnnouncer`)
- Modify: `src/main/infra/github/gh-pull-request-actions.ts`, `.test.ts`
- Modify: `src/main/ipc/pullRequests.ts`, `src/shared/ipc.ts`, `src/preload/pullRequests.ts` (or wherever the
  `pullRequests` bridge lives), `src/main/composition.ts`
- Modify: settings: `src/shared/domain.ts` (`AppSettings.prRequestChannel: string`), `defaults.ts` (`''`),
  `persistent-settings-store.ts` + test
- Test: `src/main/domain/pull-requests.test.ts`, `src/main/ipc/pull-requests-ipc.test.ts` (new, if no IPC test exists,
  test a plain `markReadyAndAnnounce` function instead; see Interfaces)

**Interfaces:**
- Produces in `pull-requests.ts`:
  - `readyablePullRequest(item: IntakeItem): PullRequest` — throws unless a PR with `draft === true` and `role ===
    'author'` ("acme/web#88 is not your draft, so Sagelight will not mark it ready.").
  - `prAnnouncement(pr: PullRequest): string` — `<url|escaped title>`.
  - `CHANNEL = /^(#?[a-z0-9][a-z0-9._-]{0,79}|[CG][A-Z0-9]{6,})$/` and `normalizeChannel(value: string): string`
    (trim, drop a leading `#`).
  - `markReadyAndAnnounce(deps: { actions: PullRequestActions; announcer: PrAnnouncer; channel: string }, pr:
    PullRequest, signal: AbortSignal): Promise<MarkReadyResult>`.
- Produces in `ports.ts`: `markReady(pr: PullRequest, signal: AbortSignal): Promise<void>` on `PullRequestActions`;
  `interface PrAnnouncer { announce(input: { channel: string; text: string }, signal: AbortSignal): Promise<void> }`.
- Produces in `src/shared/ipc.ts`:
  ```ts
  export type MarkReadyResult =
    | { posted: 'none' }                                   // no channel set
    | { posted: 'yes'; channel: string }
    | { posted: 'failed'; channel: string; message: string };
  // PullRequestsApi
  markReady(input: { itemId: ItemId }): Promise<MarkReadyResult>;   // IPC 'pullRequests:markReady'
  announce(input: { itemId: ItemId }): Promise<void>;               // IPC 'pullRequests:announce', Retry post
  ```
- The settings schema accepts `''` or a value matching `CHANNEL`, stored normalized.

- [ ] **Step 1: Write failing tests:**
  - `prAnnouncement` of title `Fix <b> & "quotes"` and url `https://github.com/acme/web/pull/88` →
    `<https://github.com/acme/web/pull/88|Fix &lt;b&gt; &amp; "quotes">`.
  - `readyablePullRequest` refuses a non-draft PR, someone else's draft, and a ticket.
  - `markReadyAndAnnounce`: with `channel: ''` → `{posted:'none'}` and the announcer is not called; with
    `'pr-requests'` → `markReady` then `announce({channel:'pr-requests', text})` → `{posted:'yes', channel:
    'pr-requests'}`; when `announce` rejects `Slack is off` → `{posted:'failed', channel:'pr-requests', message: 'Slack
    is off'}`; when `markReady` rejects, it rejects and never announces.
  - `GhPullRequestActions.markReady` runs `gh pr ready <url>`.
  - Settings: `prRequestChannel: ' #pr-requests '` persists as `pr-requests`; `'pr requests'` is rejected.
- [ ] **Step 2: Run** `npx vitest run src/main/domain/pull-requests.test.ts src/main/infra/github
  src/main/infra/settings`. Expected: FAIL.
- [ ] **Step 3: Implement** the functions, the gh call, the IPC handlers (both run the free GitHub refresh after a
  successful `markReady`, like merge), and wire a placeholder `PrAnnouncer` in composition that Task 4 replaces.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(pull-requests): mark a draft ready and announce it`.

### Task 4: The Slack announcer agent and the runner's tool gate

**Files:**
- Create: `resources/agents/pr-announcer.md`, `src/main/infra/claude/claude-pr-announcer.ts`, `.test.ts`
- Modify: `src/main/domain/ports.ts` (`StructuredQuery.canUseTool`), `src/main/infra/claude/sdk-claude-runner.ts`,
  `sdk-claude-runner.test.ts`, `src/shared/domain.ts` (`CORE_AGENTS` gains `'pr-announcer'`),
  `fs-agent-catalog.test.ts`, `src/main/composition.ts`

**Interfaces:**
- Produces: `StructuredQuery.canUseTool?: (toolName: string, input: Record<string, unknown>) => boolean`. When set, the
  runner passes `permissionMode: 'default'`, an empty SDK `allowedTools`, and an SDK `canUseTool` that allows a call
  only when the tool is in `q.allowedTools` and the gate returns true; otherwise
  `{ behavior: 'deny', message: 'Not allowed by Sagelight.' }`. Unset, the runner behaves exactly as today.
- Produces: `class ClaudePrAnnouncer implements PrAnnouncer`, constructed with `{ runner, catalog, settings }`. Agent
  tools: the Slack connector's channel search and send-message tools (confirm exact names and the send tool's input
  field names with ToolSearch before writing the gate). The gate allows send-message only when its text field equals
  the announcement exactly. Output schema `{ sent: boolean; error: string | null }`; `sent: false` rejects with
  `error`. `maxTurns: 6`, model `settings.models.fetch`.

- [ ] **Step 1: Write failing tests:**
  - Runner: with a fake `query` that records `options`, a query with `canUseTool` gets `permissionMode: 'default'`,
    `allowedTools: []`, and an `options.canUseTool` that allows `('mcp__x__send', {text:'ok'})` when the gate allows
    and `mcp__x__send` is listed, denies an unlisted tool, and denies when the gate says no. Without `canUseTool`,
    options equal today's (`permissionMode: 'dontAsk'`).
  - Announcer: with a fake runner, the query lists only the two Slack tools, its prompt contains the channel and the
    exact text, its gate allows send-message with that text and denies any other text; `{sent:false, error:'not in
    channel'}` rejects with `not in channel`.
- [ ] **Step 2: Run** `npx vitest run src/main/infra/claude`. Expected: FAIL.
- [ ] **Step 3: Implement** runner support, the agent file (one job: resolve the channel, send the given text verbatim,
  report), the announcer, and wire it in composition in place of the placeholder.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(pull-requests): post the ready PR through the Slack connector, gated to the exact text`.

### Task 5: Mark Ready in the row

**Files:**
- Modify: `src/renderer/features/intake/RowPanels.tsx` (`ReadyConfirm`), `IntakeRow.tsx` (`RowPanel` gains
  `{ kind: 'ready-confirm'; pr: IntakeItem }`, `RowNotice` gains `retry?: { label: string; run: () => void }`),
  `IntakeView.tsx`, `src/renderer/features/settings/SettingsView.tsx` (the channel field), `src/renderer/dev/fake-api.ts`
- Test: `tests/e2e/pr-merge.spec.ts`

**Interfaces:**
- Consumes: `pullRequests.markReady`, `pullRequests.announce`, `MarkReadyResult` (Task 3).
- Produces: `markReadyQuestion(pr: IntakeItem, channel: string): string` in `merge.ts`:
  `Mark acme/web#88 ready for review and post it to #pr-requests?`, or with `''`:
  `Mark acme/web#88 ready for review? (No PR request channel set, so nothing is posted.)`
- Notices: `posted:'yes'` → `Marked acme/web#88 ready and posted it to #pr-requests.`; `'none'` → `Marked acme/web#88
  ready for review.`; `'failed'` → error tone `Marked ready, but couldn't post to #pr-requests: <message>` with
  **Retry post**.

- [ ] **Step 1: Write the failing e2e test** `'Mark Ready for Review on the owner's draft asks, marks it ready, and says
  the post failed with Claude off'`: seed the owner's draft PR and `prRequestChannel: 'pr-requests'`; click the
  primary; expect the confirm question above; Confirm; expect the fake gh log to hold `pr ready https://…`; expect the
  error notice (Claude is off in tests) with a **Retry post** button.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement** the panel, notices, retry, the settings field (TextField, `placeholder="pr-requests"`,
  description "Mark Ready for Review posts the PR here."), and the fake API.
- [ ] **Step 4: Run** it and the full checks. Expected: PASS.
- [ ] **Step 5: Docs:** README Start section gets a "PR rows" paragraph; main design doc §6.4 gains Mark Ready and the
  + menu; decision log rows for the gate and the untested live post.
- [ ] **Step 6: Commit** `feat(intake): Mark Ready for Review on the owner's drafts`.

## Part 3: Related sets

### Task 6: Shared key extraction and the set selector

**Files:**
- Create: `src/shared/jira-keys.ts`, `src/shared/jira-keys.test.ts`
- Create: `src/renderer/features/intake/related.ts`, `related.test.ts`
- Modify: `src/renderer/features/intake/item-launch.ts` (`linkedPullRequests` uses `jiraKeysOf`)

**Interfaces:**
- Produces in `jira-keys.ts`:
  - `projectsOf(items: readonly IntakeItem[]): Set<string>` — uppercase project prefixes of the Jira tickets present.
  - `jiraKeysOf(item: IntakeItem, projects: ReadonlySet<string>): string[]` — a ticket: `[externalId]`; a PR: keys
    in its title and `branch` matching `(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9_]*)-(\d+)(?![0-9])`, uppercased, kept only
    when the prefix is in `projects`, distinct, in order; other kinds: `[]`.
- Produces in `related.ts`:
  - `relatedSets(entries: readonly IntakeEntry[], projects: ReadonlySet<string>): Map<ItemId, number>` — union of
    entries sharing any key (so a PR naming two keys joins both); only sets of 2+; set numbers 0, 1, 2… by first
    appearance in `entries`.
  - `gatherSets(entries: readonly IntakeEntry[], sets: ReadonlyMap<ItemId, number>): IntakeEntry[]` — each set's
    members move up to sit right after its first (highest) member, keeping their relative order; others keep order.

- [ ] **Step 1: Write failing tests:**
  - `jiraKeysOf` PR titled `PLAT-12 and plat-13: login` with branch `fix-123-plat-14` and projects `{PLAT}` →
    `['PLAT-12','PLAT-13','PLAT-14']`; `FIX-123` dropped; `PLAT-4821` does not yield `PLAT-482`.
  - `relatedSets`: ticket PLAT-1, PR A (PLAT-1), alert, PR B (PLAT-2), ticket PLAT-2, PR C (PLAT-1 and PLAT-2) → all
    five Jira/PR rows in set 0; with C removed → PLAT-1 rows set 0, PLAT-2 rows set 1; a lone ticket gets no set.
  - `gatherSets` on [PR A(set0), X, Y, ticket(set0), Z] → [PR A, ticket, X, Y, Z].
  - Existing `linkedPullRequests` tests still pass.
- [ ] **Step 2: Run** `npx vitest run src/shared src/renderer/features/intake`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(intake): find related tickets and PRs by Jira key`.

### Task 7: Outlines and placement in the list

**Files:**
- Modify: `src/renderer/features/intake/IntakeView.tsx` (apply `gatherSets` per group, after `focusGroups`),
  `IntakeRow.tsx` (`outline: number | null` prop), the theme CSS (six set colours per theme, e.g.
  `--color-set-0`…`--color-set-5`, distinct from the status tones in all four themes)
- Modify: `src/renderer/dev/seed.ts` (a ticket with two PRs in two repos)
- Test: `tests/e2e/start.spec.ts` (or a new `tests/e2e/related.spec.ts`)

**Interfaces:**
- Consumes: `projectsOf`, `relatedSets`, `gatherSets` (Task 6).
- Sets are computed on the rows the current filters show (spec §6.3).

- [ ] **Step 1: Write the failing e2e test** `'a ticket and its PRs share an outline and sit together'`: seed PLAT-500
  ranked 5th, its PRs ranked 1st and 7th; expect the three rows adjacent in the order PR, ticket, PR, each with
  `data-set="0"`; filter to Jira only and expect the ticket without `data-set`.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement** (`data-set` attribute plus an inset ring in the set colour).
- [ ] **Step 4: Run** it and the full checks; re-shoot `intake` and the four theme shots
  (`node src/renderer/dev/screenshots.mjs`); look at each theme's shot to confirm the outlines read.
- [ ] **Step 5: Docs:** README one paragraph; main design doc §6.10 one bullet.
- [ ] **Step 6: Commit** `feat(intake): outline related tickets and PRs and keep them together`.

## Part 4: Multi-repo Start

### Task 8: Project folders on disk

**Files:**
- Create: `src/main/infra/launch/project-folders.ts`, `project-folders.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const PROJECT_NAME = /^[A-Za-z0-9._-]+$/;
  export interface ProjectFs {
    entries(dir: string): string[];               // names, dotfiles included; [] when missing
    resolve(path: string): string | null;          // realpath, null when broken
    origin(repoPath: string): string | null;       // owner/repo from <path>/.git/config, null when not a repo
    mtimeMs(path: string): number;
    mkdir(path: string): void;                     // non-recursive; throws if it exists
    symlink(target: string, path: string): void;
    remove(path: string): void;                    // rm -r, for rollback
  }
  export const nodeProjectFs: ProjectFs;
  export interface ProjectFolder { folder: string; covers: string[]; extra: number }
  export function findProjectFolders(root: string, needed: readonly string[], fs?: ProjectFs): ProjectFolder[];
  // matches only (covers every needed repo), best first: fewest extra repos, then newest mtime
  export function createProjectFolder(
    root: string, name: string, repos: readonly LocalRepo[], fs?: ProjectFs,
  ): string; // returns the new folder
  ```
- Covering: an entry covers `owner/repo` when its resolved path's `origin` equals it; with no origin, when the entry's
  name equals the repo's name (case-insensitive).
- `createProjectFolder` throws `Name it with letters, digits, dots, dashes or underscores.`, `<root>/<name> already
  exists.`; it makes the folder, one symlink per repo named after the repo's folder name, and removes the folder again
  if any symlink fails.

- [ ] **Step 1: Write failing tests** against a temp dir (real fs): a root with `app-parent/` linking `app-parent` and
  `prodigy-graphql`, `data/` linking `dippr`, `prodigy-graphql`, `prodigy-databricks-core`, and `notes-only/` with
  files; needed `[acme/app-parent, acme/prodigy-graphql]` → `[app-parent]` (`extra: 0`); needed `[acme/prodigy-graphql,
  acme/dippr]` → `[data]` (`extra: 1`); needed with an unknown repo → `[]`. Create: valid name makes symlinks that
  resolve to the clones; `bad name`, an existing name, and a failing symlink (target dir unreadable via a fake fs)
  throw and leave no folder.
- [ ] **Step 2: Run** `npx vitest run src/main/infra/launch/project-folders.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(start): find and create multi-repo project folders`.

### Task 9: Multi-repo plans in the launch service

**Files:**
- Modify: `src/main/domain/ports.ts` (`LaunchAdvice.folders: string[]` replaces `folder`),
  `src/main/infra/claude/claude-launch-advisor.ts` + test (schema `folders: string[]`, unknown folders dropped),
  `resources/agents/launch-planner.md` (may name several repos when the ticket spans them)
- Modify: `src/main/infra/launch/launch-service.ts` + test, `src/shared/domain.ts` (`LaunchPlan.project`,
  `AppSettings.multiRepoFolder`), settings defaults/store + tests, `src/main/ipc/launches.ts`, `src/shared/ipc.ts`,
  `src/preload/launches.ts`, `src/main/composition.ts`

**Interfaces:**
- Produces on `LaunchPlan`: `project: { needed: string[]; canCreate: boolean } | null` — set when the item needs 2+
  repos. With a matching project folder, `folder` is it and `canCreate` is false; with none, `folder` is null and
  `canCreate` is true.
- Needed repos: the `owner/repo` of PRs in `allItems()` linked by `jiraKeysOf` (Task 6), plus the origins of the
  advised folders; distinct, sorted.
- Produces: `LaunchService.createProject(token: LaunchToken, name: string): Promise<LaunchResult>` and IPC
  `launches.createProject({ token, name })` (`'launches:createProject'`). It resolves each needed repo to a local clone
  via `deps.repos(repoFolders)` by origin; a missing one throws `acme/api isn't cloned under ~/git, ~/src,
  ~/git_personal.`; then `createProjectFolder` and `open`.
- `launchElsewhere` saves to `workspaceMap` only when `plan.project === null` (spec: multi-repo picks are not saved).

- [ ] **Step 1: Write failing tests:** ticket PLAT-500 with linked PRs in `acme/web` and `acme/api` and a project root
  holding `orders/` that links both → plan `folder` is `<root>/orders`, `project: { needed: ['acme/api','acme/web'],
  canCreate: false }`; without it → `folder: null`, `canCreate: true`, `why` names both repos; `createProject(token,
  'orders-2')` opens Claude in the new folder; a missing clone rejects with the message above; one linked PR keeps the
  single-repo plan; `launchElsewhere` on a multi-repo plan leaves `workspaceMap` unchanged. Advisor: `folders` with one
  unknown folder drops it.
- [ ] **Step 2: Run** `npx vitest run src/main/infra/launch src/main/infra/claude src/main/infra/settings`. Expected:
  FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(start): open Claude in a multi-repo project folder`.

### Task 10: Create a project folder from the confirm

**Files:**
- Modify: `src/renderer/features/intake/RowPanels.tsx` (`LaunchConfirm`), `IntakeView.tsx`,
  `src/renderer/features/settings/SettingsView.tsx` (Multi-repo folder field), `src/renderer/dev/fake-api.ts`
- Test: `tests/e2e/start.spec.ts`

**Interfaces:**
- Consumes: `LaunchPlan.project`, `launches.createProject` (Task 9).
- With `canCreate`, the confirm reads `No project folder links acme/api and acme/web. Create one?`, a text field
  labelled `Project folder name`, **Create** (Enter), Select Path and No. Create's error shows inline and keeps the
  field.

- [ ] **Step 1: Write the failing e2e test:** sandbox HOME gets `git/web` and `git/api` repos (a `.git/config` with
  each origin) and an empty `git/multirepo_projects`; Start on the ticket with two linked PRs; type `orders`; Create;
  expect `<root>/orders/web` and `<root>/orders/api` symlinks and the Herdr Space folder `<root>/orders`; Start again
  and expect `Open Claude in ~/git/multirepo_projects/orders?`.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it and the full checks.
- [ ] **Step 5: Docs:** README Start section and main design doc §6.8 (multi-repo bullets); decision log row.
- [ ] **Step 6: Commit** `feat(start): create a multi-repo project folder from the confirm`.

## Part 5: Slack certainty

### Task 11: Certainty in the Slack scout

**Files:**
- Modify: `src/main/infra/claude/claude-slack-source.ts`, `claude-sources.test.ts`, `resources/agents/slack-scout.md`,
  `resources/agents/prioritizer.md` (one line on `certainty`), `src/main/domain/metadata.ts` (`SlackMetadata.certainty:
  number`, `certaintyReason: string`)

**Interfaces:**
- Message schema gains `certainty: z.number().int().min(0).max(100)` and `certaintyReason: z.string().min(1)`;
  `MIN_REPORTED_CERTAINTY = 25` drops below it before `wanted`; `MAX_TURNS` becomes 80.
- Produces: `AppSettings.slackCertaintyThreshold: number` (int 0–100, default 50) in `src/shared/domain.ts`,
  `defaults.ts` and the settings store schema.
- The prompt adds threads the owner has posted in and the anchor table from spec §6.5.

- [ ] **Step 1: Write failing tests:** a fake run returning messages at 100, 95, 24 → items for 100 and 95 only, each
  with `certainty` and `certaintyReason` in metadata; the prompt contains `threads the owner has posted in` and the
  anchor lines; existing review-channel filter tests still pass. Settings: `slackCertaintyThreshold` defaults to 50,
  persists 70, rejects 101 and 2.5.
- [ ] **Step 2: Run** `npx vitest run src/main/infra/claude/claude-sources.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(slack): score how surely a message needs the owner`.

### Task 12: The Pinned group and the certainty badge

**Files:**
- Modify: `src/shared/domain.ts` (`INTAKE_GROUP_IDS = ['pinned', ...FOCUS_IDS, 'rest']`), settings store test
  (`collapsedGroups` accepts `pinned`), `src/renderer/features/intake/focus.ts` + test, `presentation.ts`
  (`GROUP_PRESENTATION.pinned`: label `Pinned`, hint `Added by you, and Slack messages that surely need you`),
  `IntakeRow.tsx` (badge), `src/renderer/dev/seed.ts`
- Test: `src/renderer/features/intake/focus.test.ts`, `tests/e2e/focus.spec.ts`

**Interfaces:**
- Produces in `focus.ts`: `PINNED_CERTAINTY = 80`; `isPinned(entry: IntakeEntry): boolean` (an `addedAt` from Part 6,
  or a Slack item with `certainty >= 80`); `focusGroups` puts a `pinned` group first, always, whether or not a focus is
  selected, ordered added items first (newest `addedAt` first), then by `certainty` desc, then newest `updatedAt`.
  `IntakeEntry.addedAt` does not exist until Task 13; read it as `(entry as { addedAt?: IsoDate | null }).addedAt` here
  and type it properly in Task 13.
- Badge: Slack rows show `95%` (tone good at 80+, neutral below) in a `HoverCard` holding `certaintyReason`.
- Produces in `focus.ts` (or wherever source filters apply): `belowThreshold(entry, threshold): boolean`, true for a
  Slack item whose `certainty <= threshold`; such entries leave the list before grouping, sets and counts.
- Settings → Slack: a number field "Slack confidence threshold", description "Intake shows Slack messages above this
  confidence (0–100)."

- [ ] **Step 1: Write failing tests:** `focusGroups` with Slack items at 100, 85, 79 and no focus → groups
  `['pinned', 'rest']`, pinned `[100, 85]`; with the Features focus → `['pinned','features','rest']`; e2e: seeded
  Slack item at 95 sits under a `Pinned` header at the top and shows `95%`; `belowThreshold` at 50 hides 50 and keeps
  51 and an item with no certainty; e2e: setting the threshold to 96 hides the 95% row without a refresh.
- [ ] **Step 2: Run** `npx vitest run src/renderer/features/intake/focus.test.ts` and the e2e spec. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them and the full checks; re-shoot `intake`.
- [ ] **Step 5: Docs:** README (Slack certainty), main design doc §6.4 Slack and §6.14 groups; record one measured live
  Slack refresh (cost, turns, item count) in the decision log, or note that it was not run.
- [ ] **Step 6: Commit** `feat(intake): pin added items and the surest Slack messages at the top`.

## Part 6: The prompt bar

### Task 13: Added items in storage and Intake state

**Files:**
- Modify: `src/main/infra/sqlite/database.ts` (append migration: `CREATE TABLE added_items (id TEXT PRIMARY KEY, data
  TEXT NOT NULL, added_at TEXT NOT NULL)`)
- Create: `src/main/infra/sqlite/sqlite-added-item-store.ts`; tests in `sqlite-stores.test.ts`
- Modify: `src/main/domain/ports.ts` (`AddedItemStore`), `intake-state.ts` + test, `intake-service.ts` + test,
  `src/shared/domain.ts` (`IntakeEntry.addedAt: IsoDate | null`), `src/main/ipc/intake.ts`, `src/shared/ipc.ts`
  (`IntakeApi.removeAdded(itemId)`), preload, composition; replace the cast from Task 12 with the real field

**Interfaces:**
- Produces: `interface AddedItemStore { all(): { item: IntakeItem; addedAt: IsoDate }[]; add(items: readonly
  IntakeItem[], at: IsoDate): void; remove(itemId: ItemId): void }`.
- Produces: `IntakeState.added: ReadonlyMap<ItemId, IsoDate>`; events `{ type: 'items-added'; items: readonly
  IntakeItem[] }` and `{ type: 'added-removed'; itemId: ItemId }`. `mergeSourceItems` keeps a row whose id is in
  `added` when its source omits it, and takes the fresh copy when the source returns it.
- Produces: `IntakeService.addItems(items: readonly IntakeItem[]): number` (returns how many were new; already-added
  ids just refresh their copy) and `IntakeService.removeAdded(itemId: ItemId): void` (drops the row unless a source
  still returns it, in which case it only loses its pin).

- [ ] **Step 1: Write failing tests:** state: adding two items puts them in the list with `addedAt`; a refresh of
  their source that omits one keeps it; a refresh returning one with a new title replaces the copy, keeps `addedAt`,
  and leaves one row; `added-removed` on an item the source still returns keeps the row with `addedAt: null`; items
  added between `refresh-started` and that source's `source-finished` (omitting them) are still there after. Store:
  add/all/remove round-trip, and `added_items` survives reopening the database.
- [ ] **Step 2: Run** `npx vitest run src/main/domain src/main/infra/sqlite`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(intake): keep items the owner adds across refreshes`.

### Task 14: The intake assistant

**Files:**
- Create: `resources/agents/intake-assistant.md`, `src/main/infra/claude/claude-intake-assistant.ts`, `.test.ts`,
  `src/main/ipc/assistant.ts`, `src/preload/assistant.ts`
- Modify: `src/main/infra/claude/claude-jira-source.ts` and `claude-slack-source.ts` (export their item builders as
  `jiraItem(...)` and `slackItem(...)` for reuse), `src/shared/domain.ts` (`CORE_AGENTS` gains `'intake-assistant'`),
  `fs-agent-catalog.test.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/selftest.ts` and
  `tests/e2e/smoke.spec.ts` (API area `assistant`), `src/main/composition.ts`

**Interfaces:**
- Produces in `src/shared/ipc.ts`:
  ```ts
  export interface AssistantAnswer { answer: string; added: number; dropped: number }
  export interface AssistantApi {
    ask(input: { prompt: string }): Promise<AssistantAnswer>;  // 'assistant:ask'; prompt 1–2000 chars
    stop(): Promise<void>;                                     // 'assistant:stop'
  }
  ```
- Produces: `class ClaudeIntakeAssistant { ask(prompt: string, intake: readonly IntakeEntry[], signal: AbortSignal):
  Promise<{ answer: string; items: IntakeItem[]; dropped: number }> }`. Tools: Jira search/get-issue and Slack
  search/read-channel/read-thread/user tools (read-only); model `settings.models.fetch`; `maxTurns: 30`; 3-minute
  timeout. Output schema: `answer: string`, `add: Array<{ kind: 'jira'; key; title; summary; url; status } | { kind:
  'slack'; channelId; ts; threadTs; channelName; sender; ask; url }>`; entries failing the scouts' rules are dropped
  and counted.
- The IPC handler runs one ask at a time (a second `ask` while one runs rejects `Claude is still answering.`), adds
  items through `IntakeService.addItems` only after the run succeeds, and `stop` aborts the run. With Claude off it
  rejects `Claude is off.`

- [ ] **Step 1: Write failing tests:** with a fake runner, a valid answer with one Jira and one Slack add → two items
  built like the scouts'; an add with key `PLAT-1; rm` is dropped and counted; the prompt lists the current Intake
  (id, kind, key, title, rank); an aborted signal rejects and adds nothing; the handler refuses a second concurrent ask.
- [ ] **Step 2: Run** `npx vitest run src/main/infra/claude src/main/ipc`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(assistant): answer questions and add items with a read-only Claude run`.

### Task 15: The "> " bar, the answer panel and Remove

**Files:**
- Create: `src/renderer/features/intake/PromptBar.tsx`
- Modify: `IntakeView.tsx` (bar above `KeyHints`, answer panel above the bar), `IntakeRow.tsx` (`added` badge; + menu
  `remove` calls `intake.removeAdded`), `src/renderer/dev/fake-api.ts`, `screenshots.mjs` (`intake-prompt-answer` shot)
- Test: `tests/e2e/assistant.spec.ts` (new)

**Interfaces:**
- Consumes: `assistant.ask`, `assistant.stop` (Task 14), `intake.removeAdded` (Task 13), `MoreAction.remove` (Task 2).
- The field has `aria-label="Ask Claude"` and a visible `> ` prefix; Enter sends a non-empty prompt; Escape blurs;
  while running it is read-only with a spinner and a **Stop** button; `/` focuses it when no field has focus (add to
  `keymap.ts` and `KeyHints`). The panel (`role="region"`, name `Claude's answer`) scrolls past a third of the window,
  has a close button, and ends with `Added 2 items to Pinned.` when `added > 0`, plus `1 item dropped.` when
  `dropped > 0`.

- [ ] **Step 1: Write the failing e2e test:** with Claude off, typing `what is top?` and Enter shows an inline error
  `Claude is off.` under the bar and the field keeps the text; a seeded added item shows under Pinned with an `added`
  badge, and **Remove from Intake** in its + menu removes it.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement.** The fake API answers in dev mode so the screenshot shows a real answer.
- [ ] **Step 4: Run** it and the full checks; shoot `intake-prompt-answer` and look at it.
- [ ] **Step 5: Docs:** README (the prompt bar), main design doc (§6.10 layout, a new subsection for the assistant,
  non-goal wording updated), decision log rows.
- [ ] **Step 6: Commit** `feat(intake): ask Claude from a "> " bar and pin what it adds`.
