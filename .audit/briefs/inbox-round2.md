# Inbox round 2 (branch feat/inbox-round2, create it from main)

Owner's requests for this branch, verbatim:
> 1. Add option to close PRs without merging.
> 5. Features should prioritize anything on the current sprint board, if not already doing that.
> 6. This link (https://prodigy.slack.com/archives/C0AD8RZAEM6/p1796663871035059?thread_ts=1796655278.519699&cid=C0AD8RZAEM6) should have been flagged for "support"
> 7. Add a setting, "ignore reviews from", which allows me to ignore reviewers from people in the "PR approved" check. Add "wott-pr-approver" to that list. Essentially I don't want a PR to show as ready for merge unless it has an approval from someone other than them.
> 8. Allow me to collapse "Your Open PRs" or any other section. Don't flag open PRs independently in their own section, just assign them a higher priority weight.

A second worker is building a new theme and the app icon on another branch at the same time. Leave `src/renderer/theme/**`, `src/renderer/index.css`, `Appearance.tsx`, `src/main/index.ts` and the icon files alone. Expect a small conflict in `THEME_IDS`/settings in `@shared/domain` at integration; that is fine.

Read first: `src/renderer/features/inbox/{focus,merge,metadata,RowPanels,InboxView,InboxRow}.ts(x)`, `src/main/infra/github/{gh-source,gh-pull-request-merger}.ts`, `src/main/ipc/pullRequests.ts`, `src/main/domain/{heuristic,metadata}.ts`, `src/main/infra/claude/{claude-slack-source,claude-jira-source}.ts`, `resources/agents/*.md`, `src/main/infra/handoff/claude-flags.ts`, settings store and view.

## 1. Close a PR without merging
- Add `close(item, signal)` next to merge. Either rename the port to `PullRequestActions` or add a sibling port; keep one IPC area, `pullRequests.close`. Run `gh pr close <url>` through execFile, with no `--delete-branch` and no comment. Refuse non-PR items in the domain or IPC layer, not in the gh adapter.
- Offer it only on the owner's own PRs (`role: 'author'`). Closing someone else's PR is not part of this request.
- UI: a "Close without merging" entry, set apart at the bottom of the Merge ▾ menu (or its own action if that reads better), with the same inline confirm pattern: "Close owner/repo#N without merging?". After closing, run the free refresh as merge does.
- Add `Bash(gh pr close:*)` (and `gh pr reopen`) to the hand-off agents' disallowed list.
- **Never close a real PR.** e2e uses the sandbox fake gh and asserts the logged argv.

## 5. Sprint work first (verify, then tighten)
Features already puts Jira items with a non-null `sprint` first. The owner's live data shows "GG-1576", In Progress and assigned to them, with no sprint, which looks like the scout missed it. Make sprint membership come from a query, not from reading each issue's fields. In the per-run prompt in `claude-jira-source.ts` (not only the agent file, because the owner's copy of the agent file never updates), run `assignee = currentUser() AND sprint in openSprints() AND resolution = Unresolved` and set `sprint` from that result. Within Features: sprint work first, and inside it In Progress/In Review before To Do/Backlog. Then everything else. Unit-test the order.

## 6. Review requests in Slack go to Support
The linked thread was in a team channel, not a DM or mention. Its parent is "Spike to investigate 'subscription vs polling' for live classroom" (a GitHub link) by Benson Wong; the latest reply is "This is ready for review again". The Slack scout never collects that kind of message today.
- New setting `support: { channels: string[] }`, shown in Settings as "Review channels" under a Support section. Default it to the name of channel C0AD8RZAEM6: find it read-only with the Slack MCP (`slack_read_channel` or search). Accept names or ids.
- The per-run Slack prompt also collects review requests from the last 7 days in those channels: a message or thread reply asking for a review (PR, doc, spike, design), not written by the owner, that the owner has not replied to or reacted to. Thread replies count, as in the linked case. Flag them `reviewRequest: true`.
- DMs and mentions that ask for a review get the same flag.
- Trust the flag the way `onCall` is trusted: only for configured channels, or for DMs and mentions.
- Support matches review-requested PRs **and** Slack items with `reviewRequest: true`.
- Live check (read-only): one Slack scout run must return the linked thread as a Support item. Report it.

## 7. Ignore reviews from
- New setting `ignoredReviewers: string[]`, default `['wott-pr-approver']`, shown in Settings as "Ignore reviews from" (comma-separated) in a GitHub section.
- Check read-only with `gh` how that reviewer's login actually appears in `latestOpinionatedReviews` (a bot may be `wott-pr-approver[bot]` or an app). Match case-insensitively and ignore a `[bot]` suffix.
- Apply it in the main process when mapping GitHub PRs: drop ignored logins from `approvedBy`. If nobody else approved, the PR's `reviewDecision` is no longer `approved` (use `review-required`). Changing the setting triggers a free refresh so it applies at once.
- `mergeAvailability` blocks a PR that has no approver left after ignoring, even when GitHub says clean: "Needs an approval from someone other than wott-pr-approver" (name the ignored reviewers). The heuristic's "Approved (…)" rationale already reads `approvedBy`, so it follows.

## 8. Collapsible sections; own PRs by weight, not a section
- Remove the "Your open PRs" group. Groups are now the selected focuses, then "Everything else".
- Instead, weight the owner's own open, non-draft PRs higher:
  - The heuristic gives them a clear boost, with older ones first among equals.
  - The prioritizer prompt (bundled `prioritizer.md` and the per-run ranking prompt, because the owner's agent copy doesn't update) says the owner's own open PRs weigh more and older ones come first.
- Every group header collapses and expands: click it, with a chevron and a count. Persist collapsed groups in settings (e.g. `collapsedGroups`). j/k skip collapsed entries. Show the header for "Everything else" whenever there is another group.

## Bar
- Gates in common.md (base `main`; there is no feat/v1). Unit tests for each item.
- e2e:
  - close-PR argv through the fake gh
  - collapse a group, then relaunch, and it stays collapsed
  - an ignored-only approval shows as blocked from merge
  - Settings saves the new lists
- Live, read-only, spend ≤ $1.50 of Claude at API prices: the Slack check above, plus the `gh` reviewer-login check. Print counts, not message text.
- Update the design doc and the fake API seed. Re-shoot `node src/renderer/dev/screenshots.mjs focus` and look at the shots.
- Never write to any real PR, Slack, Jira, Datadog or Sentry object.
