# Jira Direct API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Read and write the Jira tickets already in Intake through Jira's REST API, with Claude still deciding which tickets belong there, and fall back to today's Claude + MCP path whenever the API is not configured or cannot be reached.

**Architecture:** A `JiraApi` client in `src/main/infra/jira/` (Basic auth, typed errors) feeds a `JiraApiReader` (fields → `ApiIssue`) and `JiraRows` (today's Intake rules applied to `ApiIssue`s). Stage A adds a `KnownItemRefresher` port the service runs on free refreshes, plus an API-first `ClaudeJiraSource.fetchOne`. Stage B gives the Jira scout a slim prompt and lets `JiraRows` fill the fields. Stage C wraps the Claude `TicketActions` in `ApiTicketActions`.

**Tech Stack:** Electron main (Node `fetch`), TypeScript, zod, React, vitest, Playwright Electron.

**Spec:** `docs/superpowers/specs/2026-12-09-jira-direct-api-design.md` (approved 2026-12-09). Read it beside this plan; section numbers below (§6.4 etc.) point into it.

## Global Constraints

- Command prefix for every npm/npx command: `source "${NVM_DIR:-$HOME/.nvm}/nvm.sh" >/dev/null && nvm use >/dev/null && …`
- Before each commit: `npx prettier --write src tests resources && npm run typecheck && npm run lint && npx vitest run`. Tasks with e2e also run `npx electron-vite build && SAGELIGHT_BACKGROUND=1 npx playwright test <spec>`.
- Commit messages: conventional (`feat(jira): …`). **Never** add a `Co-Authored-By` line (owner's global rule).
- The Jira token never leaves the main process, never appears in an error message or a log line, never reaches the renderer (only `hasJiraToken: boolean` does).
- An e2e run never reaches a real Jira, never opens a keychain prompt, never steals focus: `SAGELIGHT_BACKGROUND=1`, `SAGELIGHT_CLAUDE=off`, and the fake Jira server from Task 3.
- Ports live in `src/main/domain/ports.ts`; wiring only in `src/main/composition.ts`; zod at every IPC boundary.
- Status translations (`settings.statusTranslations`, `matchStatus`/`statusNames` from `@shared/statuses`) decide done, Won't Do, Icebox, In Review, In QA on both paths.
- One configured site. The API path handles only tickets whose `item.url` origin (lowercased) equals `settings.jira.site`; everything else keeps the Claude path and is never "not found".
- Fallback rule (§6.6): `JiraUnavailable` (not configured, network, Jira's timeout, 401, 403, 429, 5xx) → Claude path; `JiraRejected` (other 4xx, no matching transition) → show Jira's message, no fallback; a caller abort rethrows the caller's reason and is neither.
- Request timeout 15 s (`JIRA_TIMEOUT_MS = 15_000`); search page size 100; at most 20 pages per search.

## Review Focus

1. **A `key in (…)` search naming a deleted or forbidden key.** Jira answers 400 for the whole query ("An issue with key 'X' does not exist…"). Expected: the other keys still read and X counts as not found. Test in Task 4.
2. **The owner changes site, email or token mid-session.** Expected: the cached `myself()`, `fields()` and token kind (site vs scoped) reset, and the next call uses the new credentials. Test in Task 2.
3. **The service's own timeout or quit aborts an API call.** Expected: the caller's reason is rethrown, not turned into `JiraUnavailable`, so no Claude run starts after a timed-out write. Test in Task 2.
4. **The API is down for hours with free auto-refresh every 5 minutes.** Expected: one log line per session, the Jira chip keeps its last status, and no row changes or drops. Tests in Tasks 5 and 6.
5. **A Won't Do comment with several lines, emoji or `<`/`&`.** Expected: Jira shows it character for character, in one paragraph with line breaks. Test in Task 2.

---

## Stage A: fresh rows

### Task 1: Jira site, email and token in settings

**Files:**
- Modify: `src/shared/domain.ts` (AppSettings, SettingsPatch, new `JiraSettings`, `JIRA_SITE`)
- Modify: `src/main/domain/ports.ts` (`SettingsStore`)
- Modify: `src/main/infra/settings/persistent-settings-store.ts`, `in-memory-settings-store.ts`, `defaults.ts`
- Modify: `src/shared/ipc.ts`, `src/preload/` settings bridge, `src/main/ipc/settings.ts`, `src/renderer/dev/fake-api.ts`, `src/renderer/dev/seed.ts`
- Test: `src/main/infra/settings/persistent-settings-store.test.ts`

**Interfaces:**
- Produces:
  - `export interface JiraSettings { site: string | null; email: string | null }`, with `AppSettings.jira: JiraSettings` and `AppSettings.hasJiraToken: boolean`.
  - `SettingsPatch = Partial<Omit<AppSettings, 'hasApiKey' | 'hasJiraToken'>>`.
  - `export const JIRA_SITE = /^https:\/\/[a-z0-9-]+\.atlassian\.net$/i` in `@shared/domain`.
  - `SettingsStore.setJiraToken(token: string | null): AppSettings` and `SettingsStore.getJiraToken(): string | null`.
  - `SettingsApi.setJiraToken(token: string | null): Promise<AppSettings>` on channel `'settings:setJiraToken'`.

- [ ] **Step 1: Write the failing tests** in `persistent-settings-store.test.ts`:
  - `stores the Jira token encrypted, apart from the Anthropic key`. After `setJiraToken('tok-1')`:
    - `get().hasJiraToken === true` and `get().hasApiKey === false`;
    - the kv value under `'jiraApiToken'` is not `'tok-1'`;
    - `getJiraToken() === 'tok-1'`.
  - `clears the Jira token with null or blank`: `setJiraToken('  ')` deletes `'jiraApiToken'`, and `hasJiraToken` is false.
  - `refuses to store the Jira token without the keychain`: throws `'The OS keychain is not available, so the Jira token cannot be stored safely.'`
  - `keeps hasJiraToken across update()`.
  - `normalizes jira.site and refuses other hosts`:
    - `settingsPatchSchema.parse({ jira: { site: 'https://Acme.atlassian.net/', email: 'a@b.co' } }).jira.site === 'https://acme.atlassian.net'`;
    - `'http://acme.atlassian.net'` and `'https://evil.test'` throw;
    - `''` becomes null.
  - `reads a settings file without jira as nulls`.
- [ ] **Step 2: Run** `npx vitest run src/main/infra/settings/persistent-settings-store.test.ts`. Expected: FAIL (no `setJiraToken`).
- [ ] **Step 3: Implement.**
  - Add `fields.jira` in `persistent-settings-store.ts`, with stored `.catch({ site: null, email: null })`:
    - site: trim, lowercase, strip one trailing `/`, empty → null, then must match `JIRA_SITE`;
    - email: trim, empty → null, else `z.string().email().max(254)`.
  - Store the token encrypted under `JIRA_TOKEN_KEY = 'jiraApiToken'`, mirroring `setApiKey`/`getApiKey`.
  - Carry `hasJiraToken` through `update()` the way `hasApiKey` is carried.
  - Defaults: `jira: { site: null, email: null }` and `hasJiraToken: false`. Update `InMemorySettingsStore`, `ipc/settings.ts` (`z.string().nullable()`), the preload bridge, `fake-api.ts` and the dev seed to match.
- [ ] **Step 4: Run** the same test file, then `npm run typecheck`. Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `feat(settings): Jira site, email and an API token kept in the keychain`.

### Task 2: `JiraApi` client

**Files:**
- Create: `src/main/infra/jira/jira-api.ts`
- Test: `src/main/infra/jira/jira-api.test.ts`

**Interfaces:**
- Consumes: `JiraSettings` (Task 1).
- Modify: `src/shared/domain.ts` (add `export type JiraConnection`).
- Produces (all exported from `jira-api.ts`):
  ```ts
  export interface JiraCredentials { site: string; email: string; token: string }
  export class JiraUnavailable extends Error {}   // name 'JiraUnavailable'
  export class JiraRejected extends Error { constructor(message: string, readonly status: number | null) }
  export interface JiraUser { accountId: string; displayName: string }
  export interface JiraField { id: string; name: string; custom: string | null }   // custom = schema.custom
  export interface JiraRawIssue { key: string; fields: Record<string, unknown> }
  export interface JiraTransition {
    id: string; name: string;
    to: { name: string; category: 'new' | 'indeterminate' | 'done' | null };
    resolutions: readonly string[];   // allowed Resolution names on this transition's screen, [] when none
  }
  // JiraConnection lives in @shared/domain (the renderer needs it): { ok: true; displayName: string } | { ok: false; message: string }
  export interface JiraApiDeps {
    credentials: () => JiraCredentials | null;
    fetch?: typeof fetch;
    /** e2e only (SAGELIGHT_FAKE_JIRA_API): every request goes here; no scoped-token retry. */
    baseUrl?: string;
    timeoutMs?: number;   // default JIRA_TIMEOUT_MS = 15_000
  }
  export class JiraApi {
    constructor(deps: JiraApiDeps);
    configured(): boolean;
    site(): string | null;
    /** True when `url`'s origin, lowercased, is the configured site. */
    handles(url: string): boolean;
    myself(signal: AbortSignal): Promise<JiraUser>;              // cached per credentials
    testConnection(signal: AbortSignal): Promise<JiraConnection>; // uncached; never rejects
    fields(signal: AbortSignal): Promise<readonly JiraField[]>;   // cached per credentials
    search(jql: string, fields: readonly string[], signal: AbortSignal): Promise<JiraRawIssue[]>;
    transitions(key: string, signal: AbortSignal): Promise<JiraTransition[]>;  // always expand=transitions.fields
    transition(key: string, id: string, signal: AbortSignal, resolution?: string): Promise<void>;
    assign(key: string, accountId: string, signal: AbortSignal): Promise<void>;
    comment(key: string, text: string, signal: AbortSignal): Promise<void>;
  }
  ```

- [ ] **Step 1: Write the failing tests** against a fake `fetch` that records `{ url, method, headers, body }`:
  - `sends Basic auth for email:token to the site`: the header is `Basic ${btoa('a@b.co:tok')}`, and the URL starts with `https://acme.atlassian.net/rest/api/3/`.
  - `retries a 401 through the scoped gateway and remembers it`:
    - the first request to the site gets 401;
    - `GET https://acme.atlassian.net/_edge/tenant_info`, sent without auth, answers `{ cloudId: 'c-1' }`;
    - the retry and every later call go to `https://api.atlassian.com/ex/jira/c-1/rest/api/3/…`.
  - `is unavailable when both token kinds get 401`: rejects with `JiraUnavailable` after one tenant_info call.
  - `pages search with nextPageToken`:
    - two pages, the second request's body carries `nextPageToken: 'p2'`, and the result holds both pages' issues;
    - each body is `{ jql, fields, maxResults: 100 }` POSTed to `/rest/api/3/search/jql`.
  - `types 401, 403, 429, 500, a network error and Jira's timeout as JiraUnavailable`.
  - `types 400 and 404 as JiraRejected with Jira's words`: body `{ errorMessages: ['Issue does not exist'], errors: {} }` gives message `'Issue does not exist'` and status 404.
  - `rejects with the caller's reason when the caller aborts`: `rejects.toBe(reason)` and is not an instance of `JiraUnavailable`. (Review Focus 3)
  - `never puts the token in an error`:
    - a fetch that throws `new Error('boom Basic …tok…')` gives a message without `'tok'`;
    - a 400 body echoing the token gives the same.
  - `is unavailable when not configured, without calling fetch`.
  - `caches myself and fields until the credentials change`: two `myself()` calls make one request; after the token changes, the next call makes a new request, and the token kind is detected again. (Review Focus 2)
  - `handles only the configured site`: `handles('https://ACME.atlassian.net/browse/A-1')` is true; `handles('https://other.atlassian.net/browse/A-1')` is false.
  - `testConnection answers Connected or Jira's error, never rejects`:
    - `{ ok: true, displayName: 'Owner' }`;
    - on 401, `{ ok: false, message: 'Jira refused this email and token (401). If your organization blocks API tokens, Sagelight keeps using Claude.' }`;
    - not configured: `{ ok: false, message: 'Set the site, email and token first.' }`.
  - `posts a comment as one ADF paragraph, lines joined by hard breaks`: `comment('A-1', 'one\ntwo & <3 🎉')` POSTs to `/rest/api/3/issue/A-1/comment` with body
    `{ body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{type:'text',text:'one'},{type:'hardBreak'},{type:'text',text:'two & <3 🎉'}] }] } }`. (Review Focus 5)
  - `transitions with and without a resolution`:
    - POST `/rest/api/3/issue/A-1/transitions` with `{ transition: { id: '31' } }`;
    - with a resolution, `{ transition: { id: '31' }, fields: { resolution: { name: "Won't Do" } } }`.
  - `reads transitions with their allowed resolutions`:
    - `GET …/transitions?expand=transitions.fields`;
    - `fields.resolution.allowedValues[].name` maps to `resolutions`;
    - `to.statusCategory.key` maps to `to.category`.
  - `assigns by accountId`: PUT `/rest/api/3/issue/A-1/assignee` with `{ accountId: 'acct-ana' }`.
- [ ] **Step 2: Run** `npx vitest run src/main/infra/jira/jira-api.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement `JiraApi`.**
  - Each request's signal is `AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])`. When `signal.aborted`, rethrow `signal.reason`.
  - Parse each response with a small zod schema. A response that doesn't parse is `JiraRejected('Jira answered in an unexpected shape', status)`.
  - Build messages only from the status and Jira's `errorMessages` / `errors` values, then pass every message through `redact(message, token)`.
  - Key the caches and the token kind (`'unknown' | 'site' | 'scoped'`) by `site|email|token`.
- [ ] **Step 4: Run** the test file. Expected: PASS.
- [ ] **Step 5: Commit** `feat(jira): a REST client with typed errors for the Jira API`.

### Task 3: Jira section in Settings, Test connection, and the fake Jira server

**Files:**
- Create: `src/renderer/features/settings/JiraSettings.tsx`
- Modify: `src/renderer/features/settings/SettingsView.tsx` (a `<Section title="Jira" {...sectionProps('jira')}>` right after "Status translations")
- Modify: `src/shared/ipc.ts`, preload, `src/main/ipc/settings.ts`, `src/renderer/dev/fake-api.ts`, `src/main/composition.ts`
- Create: `tests/e2e/fake-jira.ts`, `tests/e2e/jira-api.spec.ts`

**Interfaces:**
- Consumes: `JiraApi`, `JiraConnection` (Task 2); `setJiraToken` (Task 1).
- Produces:
  - `SettingsApi.testJira(): Promise<JiraConnection>` on channel `'settings:testJira'`. `SettingsIpcDeps.testJira: () => Promise<JiraConnection>`.
  - In `composition.ts`, a single `jiraApi: JiraApi` that later tasks use. Its credentials come from `settings.get().jira` plus `settings.getJiraToken()`. When `SAGELIGHT_FAKE_JIRA_API` matches `^http:\/\/127\.0\.0\.1:\d+$`, it is passed as `baseUrl` and the token is the literal `'e2e-token'`, so no keychain is touched. Any other value is ignored.
  - In `tests/e2e/fake-jira.ts`:
    ```ts
    export interface FakeIssue { key: string; summary: string; status: string; category: 'new'|'indeterminate'|'done';
      assignee: { accountId: string; displayName: string } | null; sprint: { name: string; state: string } | null;
      flagged: boolean; development: string | null; updated: string }
    export interface FakeJira { url: string; issues: Map<string, FakeIssue>; requests: { method: string; path: string; body: unknown }[];
      failWith: number | null; transitions: Map<string, { id: string; name: string; to: string }[]>; close(): Promise<void> }
    export function startFakeJira(): Promise<FakeJira>
    ```
    The routes:
    - `GET /rest/api/3/myself` answers `{ accountId: 'acct-owner', displayName: 'Owner Invented' }`.
    - `GET /rest/api/3/field` lists Sprint `customfield_10020` (`gh-sprint`), Development `customfield_10000` (`devsummarycf`) and Flagged `customfield_10021` (multicheckboxes, named "Flagged").
    - `POST /rest/api/3/search/jql` handles `key in (…)` and the sprint-board JQL. For the sprint board it returns every issue with an assignee, plus two extra issues assigned to `acct-ana` "Ana Ortiz" and `acct-sam` "Sam Quinn".
    - The transitions GET and POST (a POST sets the issue's status to the transition's `to`), the assignee PUT, and the comment POST.
    - While `failWith` is set, every route answers that status.

- [ ] **Step 1: Write the failing e2e test** `Settings tests the Jira connection` in `tests/e2e/jira-api.spec.ts`. Follow the setup pattern of `refresh-item.spec.ts`.
  - Seed the throwaway profile with `settings.json` holding `{ settings: { jira: { site: 'https://acme.atlassian.net', email: 'owner@example.test' }, autoRefresh: { free: null, claude: null } } }`.
  - Launch with `SAGELIGHT_CLAUDE: 'off'` and `SAGELIGHT_FAKE_JIRA_API: fake.url`.
  - Open Settings, click "Test connection", and expect the text `Connected as Owner Invented`.
- [ ] **Step 2: Run** `npx electron-vite build && SAGELIGHT_BACKGROUND=1 npx playwright test tests/e2e/jira-api.spec.ts`. Expected: FAIL (no Jira section).
- [ ] **Step 3: Implement** `JiraSettings({ jira, hasJiraToken, suggestedSite, onSave, onSaveToken, onTest })`:
  - Site `TextField` labelled "Jira site". When `jira.site` is null its initial draft is `suggestedSite`, but nothing is saved until committed. `SettingsView` derives `suggestedSite` from `sagelight.intake.getSnapshot()`: the first Jira item whose `new URL(url).origin` matches `JIRA_SITE`.
  - Email `TextField` labelled "Atlassian email".
  - A token field patterned on `ApiKeyField`: aria-label "Jira API token", buttons "Save token" and "Clear", and a status line "A token is stored in the OS keychain." / "Not set. Sagelight reads Jira through Claude."
  - A link to `https://id.atlassian.com/manage-profile/security/api-tokens`, opened through the existing external-link helper.
  - A "Test connection" button that shows `Connected as <displayName>` or the message.
  - Wire the IPC: `testJira` calls `jiraApi.testConnection(AbortSignal.timeout(20_000))`.
- [ ] **Step 4: Run** the e2e spec, then the unit suite. Expected: PASS.
- [ ] **Step 5: Commit** `feat(settings): a Jira section with Test connection`.

### Task 4: `JiraApiReader` and `JiraRows`' rules

**Files:**
- Create: `src/main/infra/jira/jira-api-reader.ts`, `src/main/infra/jira/jira-rules.ts`, `src/main/infra/jira/jira-rows.ts`
- Modify: `src/main/infra/claude/claude-jira-source.ts` (import `settled`, `OPEN_SPRINT`, `READY_LIMIT` from `jira-rules.ts` instead of defining them; no behaviour change)
- Test: `src/main/infra/jira/jira-api-reader.test.ts`, `src/main/infra/jira/jira-rows.test.ts`

**Interfaces:**
- Consumes: `JiraApi` (Task 2), `jiraItem` and `JiraIssue` from `claude-jira-source.ts`, `excerpt` from `gh-source.ts`.
- Produces:
  ```ts
  // jira-rules.ts
  export const READY_LIMIT = 10;
  export const OPEN_SPRINT = 'Open sprint';
  export function settled(status: string, category: JiraIssue['statusCategory'], translations: StatusTranslations): boolean; // done category, or translated done / wont-do / icebox
  // jira-api-reader.ts
  export interface ApiIssue {
    key: string; siteUrl: string; title: string; status: string; statusCategory: 'to-do' | 'in-progress' | 'done' | null;
    priority: string | null; due: string | null; updated: string;
    assignee: { accountId: string; displayName: string } | null; heldByOwner: boolean;
    activeSprint: string | null;   // active sprint's name, OPEN_SPRINT when it has none, null when no active sprint
    flagged: boolean; merged: boolean; excerpt: string | null;
  }
  export class JiraApiReader { constructor(api: JiraApi); read(keys: readonly string[], signal: AbortSignal): Promise<ReadonlyMap<string, ApiIssue>> }
  // jira-rows.ts
  export interface RowContext { ready: boolean; summary: string | null; added: boolean; worked: boolean }
  export function apiItem(issue: ApiIssue, context: Pick<RowContext, 'ready' | 'summary'>): IntakeItem;
  export function keepsRow(issue: ApiIssue, context: Pick<RowContext, 'added' | 'worked'>, translations: StatusTranslations): boolean;
  ```

- [ ] **Step 1: Write the failing reader tests.** Use a stub `JiraApi` with `myself`, `fields`, `search` and `site`.
  - `asks for the standard fields and the custom fields found by schema type`:
    - the Sprint field is named "Sprint (team)" and still found by `gh-sprint`;
    - the search's fields equal `['summary','status','assignee','priority','duedate','updated','description','customfield_10020','customfield_10000','customfield_10021']`.
  - `finds Flagged by its multicheckbox type and name, else by name alone`.
  - `maps status categories`: new → 'to-do', indeterminate → 'in-progress', done → 'done', missing → null.
  - `reads the active sprint`: an entry with state active and name "GG 42" gives 'GG 42'; active with no name gives 'Open sprint'; only closed or future sprints give null.
  - `reads merged PRs from the Development text`:
    - `'{pullrequest={dataType=pullrequest, state=MERGED, stateCount=2}, json=…}'` is true;
    - `state=OPEN`, `state=DECLINED` and null are false.
  - `heldByOwner compares the assignee with myself()`.
  - `excerpt is the description's first ADF paragraph as plain text`: it goes through `excerpt(text, 200)`, and null when there is no description.
  - `batches 150 keys into searches of 100`: two searches whose JQL is `key in (…)`.
  - `drops keys Jira says do not exist and retries once`. (Review Focus 1)
    - The first search rejects with `JiraRejected("An issue with key 'GG-9' does not exist for field 'key'.", 400)`.
    - The retry leaves out GG-9.
    - The result has no GG-9.
    - A second rejection propagates.
- [ ] **Step 2: Write the failing rules tests** in `jira-rows.test.ts`.
  - `apiItem: unassigned only for a ready row still unassigned`:
    - `ready: true` with no assignee gives `assignment 'unassigned'`;
    - `ready: true` held by the owner gives 'assigned';
    - `ready: false` with no assignee gives 'assigned'.
  - `apiItem: sprint only when the owner holds it or it is ready`: someone else holds it with an active sprint, and `sprint` is null.
  - `apiItem: assignedTo names someone else, null for the owner and for nobody`.
  - `apiItem: keeps the row's summary; the excerpt only when the row has none, '' when neither`.
  - `apiItem builds the same item jiraItem does for the same fields`: equal `fingerprint` and `url`.
  - `keepsRow` as a table, each line `[case, expected]`:
    - settled and worked on → false;
    - settled and added → true;
    - Icebox and not added → false;
    - someone else holds it, not added or worked on → false;
    - someone else holds it and worked on → true;
    - someone else holds it and added → true;
    - the owner holds it → true;
    - unassigned → true.
- [ ] **Step 3: Run** `npx vitest run src/main/infra/jira`. Expected: FAIL.
- [ ] **Step 4: Implement** the reader and the two pure functions. `keepsRow` is: `added || ((!settled(...)) && (worked || assignee === null || heldByOwner))`. The test table is the source of truth.
- [ ] **Step 5: Run** `npx vitest run src/main/infra` (the Claude source tests must still pass after moving the rules). Expected: PASS.
- [ ] **Step 6: Commit** `feat(jira): read Intake's ticket fields through the API, by today's rules`.

### Task 5: Known-row refresh on the free auto-refresh

**Files:**
- Modify: `src/main/domain/ports.ts`, `src/main/domain/intake-state.ts`, `src/main/domain/intake-service.ts`
- Test: `src/main/domain/intake-state.test.ts`, `src/main/domain/intake-service.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // ports.ts
  /** Re-reads items already in Intake without a model call, on the free auto-refresh. */
  export interface KnownItemRefresher {
    readonly sourceId: SourceId;
    /** False when it cannot run now (not configured): the free refresh leaves this source alone. */
    available(): boolean;
    /** Fresh copies by id; null for an item that leaves. Items it leaves out of the map stay as they are. */
    refresh(items: readonly IntakeItem[], signal: AbortSignal): Promise<ReadonlyMap<ItemId, IntakeItem | null>>;
  }
  // intake-state.ts — SourceOutcome gains:
  | { type: 'refreshed'; items: ReadonlyMap<ItemId, IntakeItem | null> }
  | { type: 'kept'; status: SourceStatus }
  // intake-service.ts
  IntakeServiceDeps.knownRefreshers?: readonly KnownItemRefresher[];
  ```

- [ ] **Step 1: Write the failing reducer tests**:
  - `a refreshed outcome applies every fresh copy in one state change`:
    - two rows replaced, keeping their assessment;
    - a null drops a non-added row and marks an added one `addedOnly`;
    - a parked row whose fingerprint moved comes back into `changedSincePark`;
    - the status is `{ state: 'ok', count: <rows of that source after>, finishedAt }`.
  - `a kept outcome restores the status it carries and touches no row`.
- [ ] **Step 2: Write the failing service tests**, with a fake refresher `{ sourceId: 'jira', available, refresh, calls }`:
  - `a free refresh re-reads that source's known rows, hidden ones included`:
    - `refresh` receives exactly the Jira rows, a parked one included;
    - the fresh copies show in the snapshot;
    - the Claude source's `fetch` is never called.
  - `merges the pass in one snapshot`: the publish count rises by exactly one for the `source-finished` that carries it.
  - `skips an unavailable refresher and leaves its chip alone`: `refresh-started` does not list 'jira'.
  - `a failed pass keeps the chip's status from before`: the refresher rejects, the chip still shows the earlier `ok`, and the rows are unchanged. (Review Focus 4)
  - `a full refresh and refreshSource run no refreshers`.
  - `updates the added store for an added row's fresh copy`.
  - `times the pass out with sourceTimeoutMs`.
- [ ] **Step 3: Run** `npx vitest run src/main/domain/intake-state.test.ts src/main/domain/intake-service.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement.**
  - Reducer: fold `refreshItem` over the map inside the `source-finished` case.
  - Service: `refresh(kind)` passes `withRefreshers = kind === 'free'` into `launch`. `runRefresh` then:
    1. picks the refreshers that are available and whose source is not already being fetched;
    2. captures `before = state.sources[id]` before `refresh-started`;
    3. lists their ids in `refresh-started`;
    4. runs each through `withTimeout` beside the sources;
    5. dispatches `refreshed`, or `kept` with `before` on any rejection. Don't log here: the refresher logs (Task 6).
- [ ] **Step 5: Run** the two files, then the whole unit suite. Expected: PASS.
- [ ] **Step 6: Commit** `feat(intake): re-read known rows on the free refresh through a model-free refresher`.

### Task 6: Stage A wiring: `JiraRows`, API-first ↻, fallback notice

**Files:**
- Create: `src/main/infra/jira/jira-fallbacks.ts`
- Modify: `src/main/infra/jira/jira-rows.ts` (the `JiraRows` class)
- Modify: `src/main/infra/claude/claude-jira-source.ts` (options, `fetchOne`, `notice`)
- Modify: `src/main/domain/ports.ts` (`ItemSource.notice?`), `src/shared/domain.ts` (`SourceStatus` ok gains `notice?: string`), `src/main/domain/intake-state.ts` and `intake-service.ts` (ok outcome carries `notice`), `src/renderer/features/intake/presentation.ts`, `src/main/composition.ts`
- Test: `src/main/infra/jira/jira-rows.test.ts`, `src/main/infra/jira/jira-fallbacks.test.ts`, `src/main/infra/claude/claude-sources.test.ts`, `src/renderer/features/intake/presentation.test.ts` (create it if absent), `tests/e2e/jira-api.spec.ts`

**Interfaces:**
- Consumes: Tasks 2, 4 and 5.
- Produces:
  ```ts
  // jira-fallbacks.ts
  export class JiraFallbacks {
    constructor(log?: (line: string) => void);   // default console.warn
    /** Logs `[jira] API unavailable, used Claude: <reason>` the first time per session; remembers the latest reason. */
    record(reason: string): void;
    succeeded(): void;                             // forgets the latest reason
    notice(): string | null;                       // `Jira API unavailable: used Claude (<reason>)`
  }
  // jira-rows.ts
  export interface FoundTicket { key: string; ready: boolean; summary: string | null; added: boolean; worked: boolean }
  /** What ClaudeJiraSource needs from the API side; JiraRows implements it, tests fake it. */
  export interface ApiRows {
    handles(item: IntakeItem): boolean;
    onSite(url: string): boolean;
    refresh(items: readonly IntakeItem[], signal: AbortSignal): Promise<ReadonlyMap<ItemId, IntakeItem | null>>;
    notice(): string | null;
    // Task 7 adds: ready(signal): Promise<boolean>; build(found: readonly FoundTicket[], signal): Promise<IntakeItem[]>;
  }
  export class JiraRows implements ApiRows, KnownItemRefresher {
    readonly sourceId = 'jira';
    constructor(deps: { api: JiraApi; reader: JiraApiReader; fallbacks: JiraFallbacks; translations: () => StatusTranslations;
      addedKeys: () => readonly string[]; workedKeys: () => readonly string[] });
    available(): boolean;   // api.configured()
  }
  // claude-jira-source.ts: constructor(deps, addedKeys, workedKeys, options: { rows?: ApiRows; knownItem?: (id: ItemId) => IntakeItem | null } = {})
  ```

- [ ] **Step 1: Write the failing tests**:
  - `jira-fallbacks.test.ts`:
    - `logs once per session, keeps the latest reason`: three `record` calls make one log line, and `notice()` names the third reason;
    - `succeeded() clears the notice`.
  - `jira-rows.test.ts` (`JiraRows.refresh`):
    - `reads only the rows it handles`: a row on `other.atlassian.net` is absent from the map;
    - `null for a key Jira did not return`;
    - `uses the row's assignment as ready and its summary`;
    - `applies keepsRow with added and worked keys`;
    - `records JiraUnavailable in fallbacks and rethrows it`;
    - `calls succeeded() after a read`.
  - `claude-sources.test.ts` (Jira `fetchOne`):
    - `reads through the API when the ticket is on the configured site, without Claude`: the fake runner gets 0 queries;
    - `falls back to Claude on JiraUnavailable`: one query, the onePrompt;
    - `does not fall back on JiraRejected`: rejects with Jira's message;
    - `uses Claude for a ticket on another site`.
  - Presentation: `an ok chip's detail adds the notice on its own line`.
- [ ] **Step 2: Write the failing e2e tests** in `jira-api.spec.ts`. Use one launch for the file, in serial mode, with `autoRefresh.free: 5`.
  - Seed `PLAT-500` "Show the order total on the receipt", url `https://acme.atlassian.net/browse/PLAT-500`, status `In Progress`, `assignment: 'assigned'`. The fake's copy says `In Review`, assigned to `acct-owner`.
  - `a free refresh updates the status badge through the API`: the row shows `In Review`, and `fake.requests` holds a POST to `/rest/api/3/search/jql`.
  - `↻ reads the ticket through the API`: set the fake's status to `In QA`, click "Refresh this item", and the row shows `In QA`.
  - `with the API refusing, ↻ falls back to Claude`: set `failWith = 401`, click ↻, and the row notice shows "That didn't work" with text containing `SAGELIGHT_CLAUDE=off`. Then reset `failWith = null`.
- [ ] **Step 3: Run** the unit files and the e2e spec. Expected: FAIL.
- [ ] **Step 4: Implement.**
  - `ClaudeJiraSource.fetchOne` tries `rows.refresh([item])` first when `rows?.handles(item)`, and catches only `JiraUnavailable`.
  - `ClaudeJiraSource.notice = () => this.options.rows?.notice() ?? null`.
  - `fetchFrom` puts `source.notice?.() ?? null` on the ok outcome; the reducer copies it into the ok status when non-null.
  - Composition builds, once: `fallbacks`, `reader = new JiraApiReader(jiraApi)`, and `rows = new JiraRows({ … addedKeys: addedJiraKeys, workedKeys })`, reusing the closures already passed to `ClaudeJiraSource`. It passes `{ rows }` to `ClaudeJiraSource` and `knownRefreshers: [rows]` to `IntakeService`.
- [ ] **Step 5: Run** the unit suite and `npx electron-vite build && SAGELIGHT_BACKGROUND=1 npx playwright test`. The whole e2e suite must pass, since the Jira source changed. Expected: PASS.
- [ ] **Step 6: Commit** `feat(jira): keep Intake's Jira rows fresh through the API, with Claude as fallback`.

## Stage B: Claude only finds

### Task 7: Slim scout and API-filled fields

**Files:**
- Modify: `src/main/infra/claude/claude-jira-source.ts`, `src/main/infra/jira/jira-rows.ts` (`ready`, `build`), `resources/agents/jira-scout.md`, `src/main/composition.ts` (`knownItem: (id) => intake.get(id)`)
- Test: `src/main/infra/claude/claude-sources.test.ts`, `src/main/infra/jira/jira-rows.test.ts`

**Interfaces:**
- Consumes: `ApiRows`, `FoundTicket` (Task 6), `apiItem`, `keepsRow`, `settled`, `READY_LIMIT` (Task 4).
- Produces: `ApiRows` gains `ready(signal: AbortSignal): Promise<boolean>` and `build(found: readonly FoundTicket[], signal: AbortSignal): Promise<IntakeItem[]>`, implemented on `JiraRows`. In `claude-jira-source.ts`:
  - `slimSchema = z.object({ issues: z.array(issueSchema.pick({ key: true, siteUrl: true, assignment: true, summary: true })) })`.
  - `manySchema = z.object({ issues: z.array(oneSchema) })`.
  - `private readWithClaude(keys: readonly string[], signal): Promise<IntakeItem[]>`: one run, `maxTurns: 30`, converting each entry exactly as `fetchOne` does (extract the shared `oneItem(output)`).

- [ ] **Step 1: Write the failing `JiraRows` tests**:
  - `ready() is true when myself answers, false on JiraUnavailable (recorded) and on JiraRejected`.
  - `build` reads every key in one `reader.read`. It drops:
    - keys Jira did not return;
    - Icebox tickets not added;
    - tickets `keepsRow` rejects.
  - `build` keeps at most `READY_LIMIT` ready tickets still unassigned, in input order.
  - `build` uses the found summary, then the excerpt.
- [ ] **Step 2: Write the failing source tests**, with a fake `ApiRows`:
  - `with the API ready, the scout gets the slim prompt and schema`:
    - the query's schema equals `jsonSchemaOf(slimSchema)`;
    - the prompt contains neither `sprintKeys`, `flaggedKeys`, `mergedKeys` nor `addedIssues`;
    - `maxTurns` is 25.
  - `the API fills every field`:
    - `rows.build` receives the scout's keys with `ready` from `assignment`, plus the added and worked keys with `added`/`worked` set and `summary` from `knownItem`;
    - the result is `build`'s items.
  - `myself failing runs today's full prompt`: `ready()` false, and the query uses `outputSchema` with maxTurns 40.
  - `the API failing after the slim run reads those keys in one Claude call`: `build` rejects `JiraUnavailable`, then one `manySchema` query whose prompt names every key.
  - `tickets on another site are read with Claude, the rest through the API`.
  - `added and worked-on tickets keep their row's summary on the Claude fallback read too`.
  - `JiraRejected from build fails the refresh with Jira's message`.
- [ ] **Step 3: Run** `npx vitest run src/main/infra/claude/claude-sources.test.ts src/main/infra/jira`. Expected: FAIL.
- [ ] **Step 4: Implement** `fetch()`:
  ```
  if (rows && await rows.ready(signal)) → fetchSlim; else today's path unchanged.
  fetchSlim: slim scout run → found (JIRA_KEY-checked) ∪ revisit (added ∪ worked, not found) →
    split by rows.onSite(siteUrl | knownItem(id)?.url ?? site-of-configured) →
    onSite: rows.build (JiraUnavailable → move all to Claude list) → offSite: readWithClaude, then the same Icebox/worked/added filters →
    dedupe by id, API items first.
  ```
  - `slimPrompt(today, translations)` keeps today's two groups, the Icebox clause, the JQL hints and READY_LIMIT. It asks for "key, siteUrl, assignment and summary only" and says not to read sprints, flags, Development fields or anyone's added tickets.
  - Add a "## Slim mode" section to `jira-scout.md`: "When the request asks only for key, siteUrl, assignment and summary, collect only those. Do not read sprints, the Flagged field, the Development field, or tickets the request does not ask about." Keep the full instructions for the fallback.
- [ ] **Step 5: Run** the unit suite and the full e2e suite. Expected: PASS.
- [ ] **Step 6: Commit** `feat(jira): Claude only finds Jira tickets; the API fills their fields`.

## Stage C: writes through the API

### Task 8: `ApiTicketActions`

**Files:**
- Create: `src/main/infra/jira/api-ticket-actions.ts`
- Modify: `src/main/composition.ts`, `src/main/ipc/tickets.ts` (`moved: (itemId: ItemId) => void`)
- Test: `src/main/infra/jira/api-ticket-actions.test.ts`, `tests/e2e/jira-api.spec.ts`

**Interfaces:**
- Consumes: `JiraApi`, `JiraRejected`, `JiraUnavailable` (Task 2); `JiraFallbacks` (Task 6); `TicketActions`, `Ticket`; `sprintBoardJql` (`claude-sprint-people.ts`); `WONT_DO` (`claude-ticket-closer.ts`).
- Produces: `export class ApiTicketActions implements TicketActions { constructor(deps: { api: JiraApi; fallback: TicketActions; fallbacks: JiraFallbacks; translations: () => StatusTranslations }) }`. It handles a ticket when `api.configured() && api.handles(`https://${ticket.site}`)`; otherwise every method delegates to `fallback`.

- [ ] **Step 1: Write the failing tests**, one per row of §6.6, with a stub `JiraApi` and a recording fallback:
  - `moves through the transition whose target translates to In QA`:
    - translations `in-qa: ['QA Ready']`;
    - transitions `[{id:'21',to:{name:'Done'}},{id:'31',to:{name:'QA Ready'}}]`;
    - `transition('GG-1','31')` is called and the fallback is not.
  - `rejects when no transition leads there, naming where it can go, without falling back`: message `GG-1 cannot move to In QA from here. It can move to: Done.`
  - `falls back to Claude when the transitions list is unavailable`: `fallback.moveTicket` gets the same arguments, and `fallbacks.record` is called once.
  - `does not fall back when the move itself fails`: `transition` rejects `JiraUnavailable('Jira answered 503')`, the error propagates, and the fallback is not called.
  - `assigns after the move`.
  - `says it moved but could not assign`: `Moved GG-1 to In QA, but could not assign it to Ana Ortiz: Jira answered 500`, with no fallback.
  - `closes through a Won't Do status after commenting`: the order is `transitions`, `comment`, `transition('GG-1', <wontdo id>)`.
  - `also accepts a translated Won't Do status`.
  - `closes CROW tickets through the done transition with the Won't Do resolution`: `transition('GG-1','41',signal,"Won't Do")` for the transition whose `to.category === 'done'` and whose `resolutions` include "Won't Do".
  - `rejects before any write when neither way exists`: `comment` is never called. The message is `GG-1 has no way to Won't Do: it can move to In Progress, Done.`
  - `says it commented but could not move`: `Commented on GG-1, but could not move it to Won't Do: …`, with no fallback.
  - `reads the sprint board through one search, deduped and sorted by name`: the JQL equals `sprintBoardJql(ticket, sprint)` and the fields are `['assignee']`.
  - `falls back for sprint people when search is unavailable`.
  - `delegates everything for a ticket on another site, or with the API unconfigured`.
- [ ] **Step 2: Write the failing e2e test** `Move to In QA and Assign goes through the API` in `jira-api.spec.ts`. Use a second seeded ticket in `In Review`, with fake transitions to `In QA` id `'51'`.
  - Follow the menu steps of `move-to-in-review.spec.ts`'s "Move to In QA and Assign" test, and pick "Ana Ortiz".
  - Expect `fake.requests` to hold a POST to `/rest/api/3/issue/<key>/transitions` with `{ transition: { id: '51' } }`, then a PUT to `/assignee` with `{ accountId: 'acct-ana' }`.
  - The row then shows `In QA`, re-read through `refreshItem`.
- [ ] **Step 3: Run** the unit file and the e2e spec. Expected: FAIL.
- [ ] **Step 4: Implement.**
  - Every API call before the first write is wrapped: `JiraUnavailable` → `fallbacks.record(message)` and return the fallback's result; anything else rethrows.
  - After a write, failures are only reworded, never sent to the fallback.
  - Composition:
    - `actions` is `RecordingTicketActions` when `SAGELIGHT_FAKE_JIRA_WRITES` is set, else `new ApiTicketActions({ api: jiraApi, fallback: <today's Claude object>, fallbacks, translations })`;
    - `moved: (itemId) => (jiraApi.configured() ? intake.refreshItem(itemId) : intake.refreshSource('jira')).catch(log)`.
- [ ] **Step 5: Run** the full checks: prettier, typecheck, lint, vitest, then build and the whole Playwright suite. Expected: all PASS.
- [ ] **Step 6: Commit** `feat(jira): move, assign, Won't Do and sprint people through the Jira API, with Claude as fallback`.
