# Jira through its API, with Claude finding the work

Status: for the owner's approval · Date: 2026-12-09 · Extends `2026-12-06-sagelight-ide-design.md`. "Owner" marks the
owner's decisions; "builder's call" marks proposals the owner may override.

## 1. Intent

Every Jira read and write in Sagelight runs through Claude and the Atlassian MCP connector today: the full Jira refresh
(the Jira scout, up to 40 turns), the row's ↻ refresh (up to 12 turns), Move to In Review / In QA, Move to In QA and
Assign, Close as Won't Do, and the sprint-board people list. Each waits on a Claude run and costs agent tokens.

The owner wants faster refreshes, shorter waits on ticket updates, and lower agent cost (owner). Claude keeps deciding
**which** tickets belong in Intake; once a ticket is in Intake, Sagelight reads its state and makes its changes through
Jira's REST API directly (owner). When the API is not configured or cannot be reached, everything falls back to the
Claude + MCP path that exists today (owner).

## 2. Goals, non-goals, anti-goals

Goals, in three stages that each ship alone (owner chose all three, staged):

- **A. Fresh rows.** The API re-reads every Jira ticket in Intake on the free auto-refresh and on the row's ↻.
- **B. Claude only finds.** With the API available, the Jira scout returns the tickets worth adding, and the API fills
  in every field and badge, including for tickets the owner added by hand or worked on.
- **C. Writes through the API.** Move, Move and Assign, Won't Do and the sprint-board people list call the API directly.

Non-goals:

- Replacing Claude's discovery: which assigned, ready-to-pick-up, added or worked-on tickets belong in Intake stays the
  scout's call (owner).
- The prompt bar ("> "): it stays Claude + MCP; it reasons about what to add.
- Slack and alerts: this design touches Jira only. GitHub already reads directly through `gh`.
- OAuth. The owner pastes an API token (below).

Anti-goals:

- A write that happens twice, or half-happens unseen, because a failed API call fell back to Claude after Jira already
  acted (§6.6).
- The token leaving the main process, landing in a log, or reaching the renderer.
- A Jira source that breaks when the API is misconfigured: no token, a bad token or Jira down all mean the old path, not
  an error the owner has to fix before Intake works.
- Rows whose badges disagree with Jira because two paths read different fields differently: with the API on, every
  field comes from one reader.

## 3. Constraints

- Electron main process, typed IPC, zod at every boundary, ports in `src/main/domain/ports.ts`, adapters in
  `src/main/infra`, wiring only in `src/main/composition.ts`.
- Jira Cloud only (the owner's site is an `*.atlassian.net` site). Auth is HTTP Basic with the owner's Atlassian email
  and an API token from id.atlassian.com. Builder's call: accept both kinds of token. A classic token calls
  `https://<site>/rest/api/3/…`; a scoped token gets 401 there and calls `https://api.atlassian.com/ex/jira/<cloudId>/rest/api/3/…`,
  the cloudId read once from `https://<site>/_edge/tenant_info`. The client tries the site first and remembers which
  worked. If the owner's org blocks API tokens, Test connection says so and everything stays on the Claude path. The owner confirmed (2026-12-09) their org lets them create API tokens.
- One configured site. Builder's call: the API path only handles tickets whose `item.url` origin is that site; tickets
  from any other site the scout finds keep the Claude path for reads and writes, and are never "not found".
- Secrets live in the OS keychain through Electron `safeStorage`, as the Anthropic API key does today
  (`PersistentSettingsStore.setApiKey`). The renderer only learns whether a token is set.
- The existing write gates stay in force for the Claude fallback (`canUseTool` in `claude-ticket-mover.ts`,
  `claude-ticket-closer.ts`, `claude-sprint-people.ts`). The API path enforces the same limits in code: the ticket must
  pass `closableTicket` / `NEXT_STATUS`, and an assignee must be on the sprint board the IPC handler cached
  (`ipc/tickets.ts`).
- e2e runs never reach a real Jira: `SAGELIGHT_CLAUDE=off`, `SAGELIGHT_FAKE_JIRA_WRITES`, and a new fake for the API
  (§6.8). No paid CI; checks run locally.
- Status translations (Settings → Status translations) decide what counts as done, Won't Do, Icebox, In Review and
  In QA, on both paths.

## 4. Approaches

- **A only: the API keeps rows fresh; discovery unchanged.** Fresh badges between Claude refreshes and a fast ↻, but
  the scout still reads every field, so agent cost barely moves.
- **B: A, plus Claude only finds tickets.** The scout's prompt shrinks to picking tickets; the API fills fields. Cuts
  the scout's turns, and every badge comes from one reader.
- **C: B, plus writes through the API.** Move / Assign / Won't Do / sprint people take about a second with no Claude
  run. **Chosen by the owner**, built in the order A → B → C, each stage keeping the fallback.

## 5. Order

1. Stage A: settings + token, the API client, `JiraApiReader`, the free-refresh pass over known Jira rows, ↻ through
   the API.
2. Stage B: the slim scout prompt and its schema, the API filling fields after discovery.
3. Stage C: `ApiTicketActions` for move, assign, Won't Do and sprint people, each falling back per §6.6.

## 6. Design

### 6.1 Settings and the token

A **Jira** section in Settings (builder's call: under the existing Status translations page, or its own page) with:

- **Site**: `https://<name>.atlassian.net`. Builder's call: pre-filled from the site of the Jira items already in
  Intake (`item.url` origin) when empty.
- **Email**: the owner's Atlassian login.
- **API token**: write-only, like the Anthropic key: an input that saves and clears, never shown back. Link to
  `https://id.atlassian.com/manage-profile/security/api-tokens`.
- **Test connection**: calls `GET /rest/api/3/myself` and shows "Connected as <displayName>" or Jira's error.

Stored: `settings.jira = { site: string | null, email: string | null }` in the settings store, the token encrypted under
its own key beside `anthropicApiKey`. `AppSettings` gains `hasJiraToken: boolean`. The API is **configured** when site,
email and token are all set.

### 6.2 The API client

`JiraApi` (infra, `src/main/infra/jira/`), built with the site, email and token, using Node's `fetch` in main:

- `myself()` → `{ accountId, displayName }`, cached for the session (the owner's account decides "someone else holds
  it", the `assignedTo` badge).
- `search(jql, fields)` → `POST /rest/api/3/search/jql`, paging with `nextPageToken`.
- `fields()` → `GET /rest/api/3/field`, cached for the session, to find the site's custom field ids by schema type, not
  by name: Sprint (`com.pyxis.greenhopper.jira:gh-sprint`), Development
  (`com.atlassian.jira.plugins.jira-development-integration-plugin:devsummarycf`), Flagged (the multi-checkbox field
  named "Flagged"; builder's call on the most robust match).
- `transitions(key)`, `transition(key, id)`, `assign(key, accountId)`, `comment(key, text)` for stage C (comment body
  in Atlassian Document Format, one paragraph).

Every call has a timeout (builder's call: 15 s) and honours the caller's `AbortSignal`. Errors are typed:

- `JiraUnavailable`: not configured, network failure, timeout, 401/403, 5xx. **Means: use the fallback.**
- `JiraRejected`: Jira understood and refused (400, 404, 409, a transition that does not exist). **Means: show the
  error; do not fall back.**

The token never appears in an error message or log line.

### 6.3 Reading tickets: `JiraApiReader`

`read(keys, signal)` → one `search` with `key in (...)` (batched at the API's page size) asking for `summary, status,
assignee, priority, duedate, updated, description` and the three custom fields. It returns, per key, the same shape the
scout's schemas produce today, so `jiraItem` (in `claude-jira-source.ts`) builds the item unchanged:

| Item field | From the API |
|---|---|
| `status` | `status.name` |
| `statusCategory` | `status.statusCategory.key`: `new` → to-do, `indeterminate` → in-progress, `done` → done |
| `priority` | `priority.name` |
| `due` | `duedate` |
| `updated` | `updated` |
| `assignedTo` | `assignee.displayName` when `assignee.accountId` is not `myself().accountId`; else null |
| `assignment` | `unassigned` only for a ticket found as ready to pick up (by the scout in this run, or a row whose `assignment` is already `unassigned`) that still has no assignee; `assigned` for every other ticket, added and worked-on ones included, as `claude-jira-source.ts` forces today |
| `sprint` | the name of the Sprint field's entry whose `state` is `active`, only when the owner holds the ticket or it is ready to pick up; null otherwise, as today's `sprintKeys` rule (`assignee = currentUser()`) gives. "Open sprint" when the field shows an active sprint without a name |
| `flagged` | the Flagged field is non-empty |
| `pullRequestsMerged` | the Development field's text holds `pullrequest={… state=MERGED …}`, the format the scout prompt already reads |
| `title` | `summary` |
| `summary` (the row's one-liner) | **kept from the row's existing copy** (Claude wrote it). Only when the row has none: the description's first paragraph, as plain text, trimmed (builder's call on length; the GitHub source's `excerpt` is the model) |

**The API reader follows today's rules field for field** (builder's call, so stage A's 5-minute reads and the scout's
full refreshes never disagree and badges never flip). Where this table and `claude-jira-source.ts` differ, the code wins
and the table is the bug.

A key the search does not return (deleted, moved, no permission) comes back as "not found".

"Settled" means what it means in `ClaudeJiraSource` today: `statusCategory` done, or the translated status is done,
Won't Do or Icebox. A settled ticket the owner only worked on leaves Intake; one they added by hand stays (the reducer's
existing rule).

### 6.4 Stage A: keeping known rows fresh

- **Free refresh.** When the API is configured, every free refresh also re-reads every Jira row in Intake (hidden rows
  included, so a parked ticket whose fingerprint moves comes back) in one `JiraApiReader.read`. Builder's call on the
  mechanism; the proposal: an optional `ItemSource.refreshKnown(items, signal)` the service calls on free refreshes for
  sources that have it, merged through a batched form of the existing `item-refreshed` event (one snapshot, not one per
  row). Jira's source chip shows the pass like any source refresh.
- **↻ on a row.** `ClaudeJiraSource.fetchOne` tries the API first; on `JiraUnavailable` it runs today's Claude read.
- **Not found** on either path: the row leaves unless the owner added it, as `fetchOne` returning null does today.
- **Rows whose reason to be in Intake is gone** leave on the API pass too, by the rules the next full refresh would
  apply anyway (builder's call: early, not different). The rules: a ready-to-pick-up ticket someone else picked up, or an assigned ticket now held by someone else,
  leaves unless the owner added it or worked on it (a worked-on ticket stays, with its yellow dot, as decided for
  GG-1187). Settled tickets leave as in §6.3. The API pass never adds rows; that stays Claude's.

### 6.5 Stage B: Claude only finds

When the API is configured and `myself()` answers (checked before the scout runs, so the prompt matches; builder's call
on caching that check), the Jira scout gets a slim prompt:

- Same two groups as today (assigned to the owner; ready to pick up in the open sprint, at most 10), same Icebox
  exclusion, same JQL hints.
- It returns, per ticket: `key`, `siteUrl`, `assignment` (assigned / unassigned), and `summary` (its one-line "what's
  asked of the owner"). Nothing else: no status, sprint, flag, merged PRs, `sprintKeys`, `flaggedKeys`, `mergedKeys`.
- It no longer re-reads the tickets the owner added by hand or worked on: Sagelight reads those through the API
  directly (`revisitJql`'s keys).

Then one `JiraApiReader.read` covers every key the scout returned plus the added and worked-on keys, and the source
applies today's rules: Icebox tickets dropped, worked-on tickets dropped once settled, added tickets always kept, the
ready limit kept. The scout's `summary` wins for the tickets it returned; added and worked-on tickets keep the summary
their row already had (§6.3).

Sprint membership comes from the API's Sprint field (an `active` sprint), replacing the `sprintKeys` JQL check.

Fallback: if `myself()` fails before the run, the scout runs today's full prompt. If the API fails **after** the slim
run, the source makes one Claude read of those keys with today's per-ticket fields (builder's call: a batched form of
the `fetchOne` prompt), so the refresh still completes.

`resources/agents/jira-scout.md` gets the slim instructions as a second mode; the full mode stays for the fallback.

### 6.6 Stage C: writes through the API

`ApiTicketActions` implements the existing `TicketActions` port and wraps the Claude implementation as its fallback.

- **moveTicket(ticket, to, signal, assignee?)**: `transitions(key)`, pick the one whose target status translates to
  `to` (In Review or In QA, by the owner's translations); `JiraRejected` with a clear message when none does.
  `transition(key, id)`. Then, with an assignee, `assign(key, accountId)`.
- **closeWontDo(ticket, comment)**: list the transitions first (with `expand=transitions.fields`), and post nothing
  until a way to Won't Do exists, as `claude-ticket-closer.ts` does today: the transition to a status named Won't Do
  (by the literal name `WONT_DO`, as today; builder's call to also accept the owner's Won't Do translations), else the
  done transition with the resolution set to Won't Do (CROW's workflow). Neither: `JiraRejected` before any write. Then
  `comment(key, text)`, then that transition.
- **sprintPeople(ticket, sprint)**: `search(sprintBoardJql(ticket, sprint), ['assignee'])`, deduped and sorted, the
  same JQL `claude-sprint-people.ts` builds.

Fallback rule, so nothing happens twice:

- `JiraUnavailable` **before the first write** of the action (on `transitions` or `search`): run the Claude version of
  the whole action.
- `JiraRejected` at any point: show Jira's message; no fallback.
- Any failure **after a write succeeded** (transition done, assign failed; comment posted, transition failed): no
  fallback. Show what happened, in today's style: "Moved GG-1 to In QA, but could not assign it to Ana: …" and
  "Commented on GG-1, but could not move it to Won't Do: …".

The row's confirm step, the IPC checks (`closableTicket`, `NEXT_STATUS`, an assignee from the cached board) and the
success messages stay as they are.

### 6.7 Knowing which path ran

The owner sees the API working through speed, and Settings' Test connection. Builder's call, proposed: when a refresh or
an action fell back because the API was unavailable, the main process logs it once per session with the reason, and the
Jira source chip's tooltip adds "Jira API unavailable: used Claude (<reason>)". No modal, no notification.

### 6.8 Tests

- Unit: `JiraApi` against a fake `fetch` (auth header, paging, error typing, no token in errors); `JiraApiReader`'s
  field mapping, including the custom-field discovery and the Development text; `ApiTicketActions`' fallback rule, one
  test per row of §6.6; the slim scout schema and prompt; the service's batched refresh of known rows.
- e2e: a fake Jira API, a local HTTP server started by the spec, with the Jira site setting pointed at it (builder's
  call: allow `http://127.0.0.1:<port>` only when `SAGELIGHT_FAKE_JIRA_API` is set). Cover: ↻ on a ticket through the
  API; a free refresh updating a status badge; Move to In QA and Assign through the API; the fallback path when the
  fake answers 401 (Claude off, so it shows the Claude path's error).

## 7. Settings added

| Setting | Type | Default |
|---|---|---|
| `jira.site` | `https://…atlassian.net` or null | null |
| `jira.email` | string or null | null |
| Jira API token (keychain) | secret | unset (`hasJiraToken: false`) |

## 8. Left to the builder

- Where the Jira section sits in Settings, and the pre-fill of the site.
- The exact hook for the free-refresh pass over known rows (§6.4), and batching the merge into one snapshot.
- Timeouts, page sizes, and caching of `myself()` and `fields()`.
- How the Flagged field is recognised on a site whose field is renamed.
- The batched Claude fallback read in stage B.
- The fallback tooltip and log wording (§6.7).
