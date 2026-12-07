# Renderer UI (branch feat/v1-ui)

Goal: the owner's daily command center UI, which should feel like a dense, calm, keyboard-friendly IDE (dark, with the
density of VS Code or Linear), not a web dashboard. You build the app shell look, the Inbox, Preferences and Settings
views, and a dev fake API. Read design §6.6, §6.6a, §6.10, §6.12, and the Settings fields in `src/shared/domain.ts`.

The branch already holds work from an earlier worker that was stopped: pure selectors, hand-off rules, snooze presets,
the keyboard map, and an unfinished dev fake API (the last commit is marked wip). Audit it, finish it, and squash the
wip commit into a proper one.

## You own (edit nothing else)
- `src/renderer/App.tsx`, `src/renderer/shell/**`, `src/renderer/index.css`, `src/renderer/api.ts`
- `src/renderer/features/{inbox,preferences,settings}/**`
- `src/renderer/ui/**`: primitives (Button, Badge, Menu, Popover, Kbd, StatusDot)
- `src/renderer/dev/**`
- `tests/e2e/ui.spec.ts`, and unit tests next to your sources

`features/terminals/**` and `features/agents/**` belong to other workers. Keep `<SessionsList/>` in the sidebar and
`<TerminalPanel/>` in the bottom panel. You may restyle around them.

## Data shape
- `selectVisibleEntries(snapshot, filters)` filters by kind, horizon and Hidden. Hidden shows parked and snoozed
  entries; the default shows active entries only.
- `availableHandoffs(item)`:
  - `investigate` for every item
  - `review` for `github-pr`
  - `fix-checks` for `github-pr` when CI is failing. Read that metadata key defensively.
- A `Record<ItemKind, {label, accent, icon}>` presentation registry, so rows never branch on kind.
- One hook holds the snapshot (`inbox.getSnapshot` plus `inbox.onSnapshot`). There is no second copy.

## Inbox
- Header:
  - a Refresh button
  - a chip per source covering every `SourceStatus` variant, with `needs-setup` linking to Settings
  - `lastRefreshedAt` and `rankedBy`
  - a banner when `rankingNotice` is set
- Filters for kind, horizon and Hidden.
- Dense rows showing:
  - the rank, a kind badge and the title
  - metadata highlights: status, due date, CI, channel, and "Ready to pick up" when `metadata.assignment === 'unassigned'`
  - the horizon and a one-line rationale
  - a "changed" pill when `changedSincePark` is set

  Expanding a row shows the summary and its feedback history.
- Actions:
  - ↑/↓ open an inline reason input, which is required. Enter submits; Shift submits with `toEdge`.
  - Park asks for an optional reason.
  - Snooze offers later today, tomorrow 9am, next Monday 9am, or a picked date.
  - Start calls `terminals.openItemInClaude`.
  - Hand off ▾ calls `terminals.handoff`.
  - Open link calls `inbox.openExternal`.
  - Hidden entries show Restore.
- Keys: j/k select, u/d bump, p park, s snooze, Enter start, o open link, r refresh. Show them in tooltips.
- Errors show inline and never block. No alert, confirm or prompt.

## Preferences and Settings
- Preferences lists all feedback, which can be toggled active or deleted. One line explains that the prioritizer
  reads active entries on every refresh.
- Settings:
  - the prerequisites checklist with fix hints
  - the models
  - the projects folder (`pickFolder`) and a workspace-map editor
  - auto-refresh `free` and `claude`, each with an off option, plus a cost note on claude (≈ $0.45–0.70 per run)
  - a notifications toggle
  - the API key: set or clear, showing only `hasApiKey`
  - the agents folder and custom commands

## Dev fake
`src/renderer/dev/fake-api.ts` is a complete in-memory `SagelightApi` with **invented** seed data: about 12 items
across every kind, plus feedback, parked and snoozed items, and every source status. When
`import.meta.env.VITE_FAKE_API === '1'`, `api.ts` exports the fake. Provide a way to run it that doesn't edit
package.json, and document it. It must never auto-open a browser.

## Bar
- Unit tests: the selectors, `availableHandoffs`, the snooze date maths and the key map.
- e2e (background Electron, stubbed main): every view renders an inline error state when the API rejects, and the
  sidebar navigation works.
- Visual proof: drive the fake-mode renderer with **headless** Playwright Chromium. Save screenshots to
  `docs/screenshots/` of:
  - the default Inbox
  - a row expanded
  - the bump reason input open
  - the hand-off menu open
  - the Hidden filter
  - Preferences
  - Settings

  Look at each one yourself and fix anything that looks wrong. Commit them.
