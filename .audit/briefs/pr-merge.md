# PR merge + approvers (branch feat/pr-merge, create it from main)

Goal: the owner asked for two things.
1. Allow PR merging from Sagelight.
2. When looking at PRs that have approvals, list the approvers.

Merging is the **first write to an external system** in Sagelight. It must only ever happen on an explicit owner
click plus an inline confirm. The hand-off agents stay blocked from `gh pr merge` (`src/main/infra/handoff/claude-flags.ts`).
Do not loosen that.

Read: design doc §6.4 (GitHub source), `src/main/infra/github/gh-source.ts` and its fixture, `src/main/domain/metadata.ts`,
`src/renderer/features/inbox/**` (rows, actions, keyboard map, `metadata.ts`), `src/renderer/dev/fake-api.ts`.

## Data shape (decided)
- `src/shared/domain.ts`: `export const MERGE_METHODS = ['squash', 'merge', 'rebase'] as const; export type MergeMethod = ...`.
- `src/shared/ipc.ts`: a new area `pullRequests: PullRequestsApi` with `merge(input: { itemId: ItemId; method: MergeMethod }): Promise<void>`,
  channel `IPC.pullRequests.merge`. Add `src/preload/pullRequests.ts` and wire it into `src/preload/index.ts`. Update
  the smoke e2e's expected area list. You may edit these shared files for this.
- GitHub metadata, added to the single GraphQL query in `GhSource`, with scalar values only:
  - `approvedBy`: comma-separated logins whose **latest** review on the PR is APPROVED. A later CHANGES_REQUESTED or a
    dismissal removes them. Use `latestOpinionatedReviews` or equivalent.
  - `approvals`: the count.
  - `mergeState`: `mergeStateStatus`, lowercased (clean, blocked, behind, dirty, unstable, has_hooks, draft, unknown).
  - `mergeMethods`: the repo's allowed methods in `MERGE_METHODS` order, comma-separated.
  - `baseRef`: the base branch name.
- Main: a port `PullRequestMerger { merge(item: InboxItem, method: MergeMethod, signal): Promise<void> }`.
  `GhPullRequestMerger` runs `gh pr merge <url> --<method>` through `execFile` (no shell). It refuses non-PR items and
  methods not in the item's `mergeMethods`. Do not pass `--admin`, `--auto` or `--delete-branch`; the repo's own
  auto-delete setting applies. On success, trigger the free GitHub refresh so the PR leaves the inbox. On failure,
  reject with gh's stderr so the UI can show it.
- Renderer: a pure `mergeAvailability(item): { methods: MergeMethod[] } | { blocked: string }`. It allows clean,
  unstable and has_hooks. Everything else is blocked with a plain reason: "Blocked: needs approval or required checks",
  "Behind {base}", "Has conflicts", "Draft", "State unknown, refresh".
  - On github-pr rows, a **Merge ▾** action lists the allowed methods, or shows the blocked reason disabled.
  - Choosing a method opens an inline confirm: "Squash and merge owner/repo#N into {base}?" with Confirm and Cancel.
    No `window.confirm`.
  - Key `m` opens the menu. Add it to the key map and shortcuts bar.
  - Errors show inline in the row.
- Approvers: PR rows with `approvedBy` show a compact "✓ alice, bob" signal (truncate after 2: "✓ alice, bob +1"). The
  expanded row lists everyone. Works in all three themes: use semantic tokens only, because `tokens.test.ts` enforces it.
- The fake API gets PRs in several merge states, with approvers, and a working `merge`.
- Design doc: update §3/§4 and §6.4 to say v1 is read-only **except** owner-confirmed PR merges.

## Bar
- Gates in common.md pass. Check out `main` as your base; it has everything.
- Unit tests:
  - approver parsing: latest review per author wins, dismissed and changes-requested are excluded
  - mergeState and mergeMethods mapping
  - merge argv building, plus refusal for a disallowed method or a non-PR item
  - `mergeAvailability` for every state
  - the key map
- e2e (background mode): extend the sandbox fake `gh` in `playwright.config.ts` so that when `SAGELIGHT_FAKE_GH_LOG` is set
  it appends its argv to that file. The inbox fixture needs a mergeable PR. Click Merge → Squash → Confirm, assert the
  logged argv is `pr merge <url> --squash`, and assert that a blocked PR shows its reason and cannot be merged.
- **Never merge a real PR.** Live check, read-only only: run the real `GhSource` once against the owner's `gh` and print
  per-PR approval counts and merge states. Print counts, not names.
- Screenshots (headless, fake mode): the merge menu open, the confirm, and an approvers row, in default and future,
  saved to `docs/screenshots/`. Look at them.
