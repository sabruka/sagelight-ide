# Focus modes (branch feat/focus, create it from main)

Owner's request, verbatim:
> Let's add a "Focus" section which prioritizes based on a certain type of focus. For now we're going to have:
> a. Features: Any feature work that needs to be done. Show sprint work first, and other work second.
> b. Support: Any pending PRs will be shown first.
> c. On-Call: Any pending messages in #ask-grownups-growth (configurable) or DD/Sentry alerts tagging the team
>    (setting the team(s) is a setting in settings) will be shown first.
> Pending PRs that we own are also shown first after any focus above selected, ordered by oldest first. Note that more
> than one focus can be selected; all will be shown, but the selected focii determine which tickets are shown first.

Read first: design doc (§6 sources, §7 inbox), `src/shared/domain.ts`, `src/main/domain/{metadata,heuristic}.ts`,
`src/main/infra/claude/{structured,claude-slack-source,claude-jira-source}.ts`, `resources/agents/*.md`,
`src/main/infra/github/gh-source.ts`, `src/main/composition.ts`, `src/main/infra/settings/**`,
`src/renderer/features/inbox/**` (`selectors.ts`, `FilterBar.tsx`, `InboxView.tsx`, `metadata.ts`),
`src/renderer/features/settings/**`, `src/renderer/dev/{seed,fake-api}.ts`.

You may edit the shared files (`src/shared/domain.ts`, `src/shared/ipc.ts`, `src/main/domain/ports.ts`, preload) for this.

## Decided
**Focus selection.** `FOCUS_IDS = ['features', 'support', 'on-call'] as const` in `@shared/domain`. A Focus section at the
top of the Inbox: three toggle chips (multi-select, none selected by default). The selection persists as a new setting
`focus: FocusId[]` and goes through `settings.update`, so it survives a restart.

**Ordering.** Put it in a pure renderer function, e.g. `features/inbox/focus.ts`, that takes the visible entries in display
order and returns labelled groups. The partition is stable, so ranking and bumps still decide order inside a group. An
item lands in the first group it matches. Groups:
1. One group per **selected** focus, in the order Features, Support, On-Call:
   - Features: Jira items and GitHub issues. Sprint work first (Jira with a non-null `sprint`), then the rest.
   - Support: PRs waiting on the owner's review (`role: 'review-requested'`).
   - On-Call: Slack messages from the on-call channels (new metadata `onCall: true`), and alert items (new kind, below).
2. "Your open PRs": the owner's own open, non-draft PRs (`role: 'author'`), **oldest first** by creation time. Add
   `createdAt` to the GitHub PR query and metadata. This group always applies, with or without a selected focus.
3. Everything else, in display order.
Render a small group header above each non-empty group, so the owner can see why an item is where it is. Skip the
headers when no focus is selected and there are no open PRs of the owner's. Keyboard navigation (j/k) follows the
grouped order. The kind, horizon and hidden filters still apply before grouping.

**On-call settings.** A new setting `onCall: { channels: string[]; teams: string[] }`, defaulting to
`{ channels: ['ask-grownups-growth'], teams: [] }`. Add an "On-Call" section in Settings with two comma-separated inputs:
Slack channels (a leading `#` is tolerated and stripped) and Teams. Validate it with zod like the other fields; on disk,
`.catch` falls back to the default.

**On-call Slack.** Extend the Slack scout prompt in `claude-slack-source.ts` so the same run also collects unanswered
messages from the last 7 days in the configured channels. Unanswered means no reply in the thread from anyone. Skip bot
messages. The output schema gains `onCall: boolean`, stored in metadata. Same run, no extra cost. Mirror the wording in
`resources/agents/slack-scout.md`.

**Alerts source.** A new `SourceId` `'alerts'` and item kind `'alert'`, from a new Claude scout,
`resources/agents/alert-scout.md`, plus `src/main/infra/claude/claude-alert-source.ts`.
- What it collects:
  - Datadog monitors currently in Alert or Warn whose tags name one of the teams (`team:<team>`).
  - Datadog incidents that are active for the team.
  - Unresolved Sentry issues assigned to the team (`#<team>`) and seen in the last 24 h.
- Tools: the owner's user-level MCP servers in `~/.claude.json`, `litellm-datadog` and `litellm-sentry`. List read-only
  tools by exact name. Check the exact names, e.g.:
  - `mcp__litellm-datadog__datadog-search_datadog_monitors`
  - `mcp__litellm-datadog__datadog-search_datadog_incidents`
  - `mcp__litellm-sentry__sentry-search_issues`
  - `mcp__litellm-sentry__sentry-find_organizations`
  - `mcp__litellm-sentry__sentry-find_projects`
  - `mcp__litellm-sentry__sentry-get_sentry_resource`
- First prove that a query through the Agent SDK (`settingSources: ['user']`) can see these servers. If it cannot, stop
  and report rather than work around it.
- With no teams set, throw `SourceNeedsSetupError('Set your team in Settings → On-Call')`. The source runs with the Claude
  (paid) refresh, never the free one.
- Metadata: `provider` ('datadog' | 'sentry'), `severity`, `team`, `status`, and a stable external id (monitor id,
  incident id or Sentry short id).
- Give the heuristic a base for `alert` that ranks it high. Every `Record<ItemKind, …>` and `Record<SourceId, …>` the
  compiler flags needs an entry: icons, labels, filter chips, presentation, the source list in the header, and the
  prioritizer prompt (mention alerts and on-call messages).

**Cost.** Measure one live alert-scout run and update `CLAUDE_RUN_USD` and its comment in
`src/renderer/features/settings/cost.ts` if the range moves.

## Bar
- Gates in common.md pass (base: `main`).
- Unit tests:
  - the grouping function: each focus alone; all three; overlap (first match wins); Features sprint-first; owned PRs
    oldest-first; nothing selected; filters still applied
  - the settings schema: channels with `#` stripped, the default, fallback for bad stored data
  - the alert source's mapping and needs-setup
  - the Slack `onCall` mapping
  - the heuristic for `alert`
- e2e (background mode, fake data):
  - toggling Features, then also Support, reorders the list with the expected group headers
  - the selection survives a relaunch
  - the Settings On-Call inputs save
- Live, read-only, total spend ≤ $1.50: one alert-scout run with the owner's team. First discover the team name, e.g.
  from Datadog `team:` tags on monitors or the owner's Sentry teams; report what you chose. Also one Slack scout run.
  Print counts, providers and the run cost, not message text.
- Screenshots (headless, fake mode): Inbox with Features and On-Call selected, and the Settings On-Call section, in
  default and fantasy, saved to `docs/screenshots/focus/`. Look at them.
- Update the design doc with a short Focus section.
