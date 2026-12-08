# Intake assistant, PR actions, related sets and multi-repo Start

Status: for the owner's approval (builder check done) · Date: 2026-12-07 · Extends `2026-12-06-sagelight-ide-design.md` (§6.4, §6.8,
§6.10, §6.14). "Owner" marks the owner's decisions; "builder's call" marks proposals the owner may override.

## 1. Intent

The owner triages work in Intake and starts it in their worker app (iTerm or Herdr). Six changes make that faster:

1. **Failed syncs explain themselves.** Hovering a failed source chip shows why it failed (owner).
2. **PR rows lead with their next step.** Merge on a PR ready for review; Mark Ready for Review on a draft, which also
   announces it in Slack (owner).
3. **Related items read as one piece of work.** A Jira ticket and the PRs that name its key share a coloured outline and
   sit together (owner).
4. **Start handles work that spans repos** by opening Claude in a multi-repo project folder (owner).
5. **Slack surfaces what needs the owner,** scored by certainty; the surest jump to the top (owner).
6. **A "> " prompt bar** lets the owner ask Claude to look things up and add items to Intake (owner).

## 2. Goals, non-goals, anti-goals

Goals: the six changes above, each shippable on its own, in the order of §5.

Non-goals:

- The prompt bar acting on Intake (bump, park, snooze, Start, Merge) or remembering earlier prompts (owner chose
  look-up-and-add only).
- Merging a ticket and its PRs into one row. They stay separate rows, because a ticket can have several PRs in several
  repos (owner).
- Editing an existing multi-repo folder (adding or removing links). Sagelight only finds and creates them.

Anti-goals:

- Posting to Slack, or marking a PR ready, without the owner's click and an inline confirm.
- The assistant or the Slack scout inventing items: every item carries ids the source returned, validated like the
  scouts' output today.
- Actions that flicker or vanish under the pointer (the stray mouse events of the 2026-12-07 hover fix).

## 3. Constraints

- Electron app as in the main design: typed IPC, zod at the boundary, ports in `src/main/domain/ports.ts`, composition
  in `src/main/composition.ts`, agents as editable files in `resources/agents/`.
- Claude runs go through the Agent SDK runner (`SdkClaudeRunner`) and the owner's claude.ai connectors (Jira, Slack).
  They count toward the owner's Claude plan, so none runs on a timer.
- External writes stay rare and explicit: merging, closing the owner's PRs, and now marking a PR ready plus one Slack
  post. Everything else stays read-only.
- Tests never post, merge, open a terminal app or take focus: background mode records these calls
  (`desktop-calls.jsonl`), `SAGELIGHT_CLAUDE=off` keeps Claude out, and e2e runs against the sandbox fakes.

## 4. Approaches

**Prompt bar.** (a) One Claude run per prompt inside Sagelight, with a read-only agent that returns an answer and items
to add. (b) Open Claude in the worker app: a full chat, but it cannot add to Intake. (c) A running chat with memory:
follow-ups work, but it costs more and needs a bigger UI. **Picked: (a)** (owner).

**Posting to Slack.** (a) Through the owner's Claude Slack connector: a short agent run allowed only to send that one
message; no new credentials; about 10–20 s and plan usage. (b) A Slack bot token or webhook in the keychain: instant, but
the owner creates and maintains a Slack app. **Picked: (a)** (owner).

## 5. Order

Baseline: `main` at `3a28ba2` (Resume, QA, Merge PR, the hover fix, model drop-downs and the Sagelight IDE name,
committed and pushed on 2026-12-07).

1. Failed-sync hover. 2. PR primary actions. 3. Related sets. 4. Multi-repo Start (uses 3's linking). 5. Slack
certainty. 6. Prompt bar (uses 5's Pinned group). Each lands with its tests and docs before the next starts (builder's
call).

## 6. Design

### 6.1 Failed-sync hover

The chip already carries the error as a native `title`, which the owner never sees: native tooltips likely die under the
same stray mouse events that broke row hover (builder verifies). A failed chip becomes a button that opens a small
popover on hover, focus or click: the source, "Failed <relative time>", and the full error, selectable. Needs-setup chips
keep opening Settings, with their hint in the same popover (builder's call). The builder checks the other native
`title` tooltips the owner relies on (row buttons) and moves them to the same popover if they fail the same way.

### 6.2 PR primary actions

PR rows get the primary split button tickets have: the label with its icon after it, then a **+** (owner).

| PR | Primary | + menu |
|---|---|---|
| Open, not a draft | **Merge** | the repo's other merge methods; **Close without merging** on the owner's own PRs |
| The owner's own draft | **Mark Ready for Review** | **Close without merging** |
| Someone else's draft | none | none |

- **Merge** opens the existing inline merge confirm with the repo's first allowed method (squash, merge, rebase order).
  When GitHub would refuse (blocked, behind, conflicts, needs a human approval), Merge is disabled and its hover popover
  says why. The PR row's Merge ▾ menu goes away; `m` opens the merge confirm (builder's call).
- **Close** keeps today's rule: only the owner's own PRs (main refuses others).
- **Mark Ready for Review** opens an inline confirm: "Mark acme/web#88 ready for review and post it to
  #pr-requests?" Confirm runs `gh pr ready <url>`, then posts to the **Primary PR request channel**
  (`settings.prRequestChannel`, a channel name or id, Settings → GitHub). The post is the PR title as a link to the PR (owner). The Slack connector's send tool takes standard markdown, so the text is `[Debounce the search box](https://github.com/acme/web/pull/88)` (builder's call, found 2026-12-07 from the tool's own description; Slack's `<url|title>` would likely post as raw text).
  - The post goes through a new `pr-announcer` agent whose only tools are channel lookup and send-message; main builds
    the exact text and the agent must send it verbatim. Main validates the channel setting and the PR URL first.
  - With no channel set, the confirm reads "Mark acme/web#88 ready for review? (No PR request channel set, so nothing
    is posted.)" (builder's call).
  - When `gh pr ready` succeeds and the post fails, the row says "Marked ready, but couldn't post to #pr-requests: …"
    with **Retry post** (builder's call).
  - A free GitHub refresh follows, as after a merge.
  - No live test of the post for now (owner): nothing yet confirms the connector turns the markdown link into a Slack link. The first real Mark Ready is that check; the decision log records the result.
- Ticket rows keep Merge PR for an approved, mergeable linked PR (§6.8 of the main design).

### 6.3 Related sets

- **Linking:** an item belongs to the set of a Jira key when it is that Jira ticket, or a PR whose title or branch names
  the key (the Merge PR rule: case-insensitive, not part of a longer key). A set needs at least two items in the current
  list; two PRs sharing a key form a set even when the ticket is not in Intake.
- **Overlaps:** a PR that names two keys joins both sets into one, with one outline (builder's call).
- **What counts:** only rows the current filters show. A set member in the Pinned group stays there and does not pull
  its set in; the outline still marks them related (builder's call).
- **Outline:** every row of a set gets the same coloured outline, an inset ring, from a palette of six theme colours,
  assigned in list order so neighbouring sets differ (builder's call on palette and exact styling; it must work in all
  four themes).
- **Placement:** the set's rows sit together, in rank order, where its highest-ranked active row would be, inside that
  row's focus group. Parked and snoozed rows stay hidden and are not pulled in. Bumps still move one row's rank; the set
  re-forms around its highest row (builder's call).
- Purely a display rule in the renderer (`focus.ts`-style selector). Ranking and storage do not change.

### 6.4 Multi-repo Start

- **Repos a ticket needs:** the repos (`owner/repo`) of its linked PRs in Intake, plus the repo or repos the
  `launch-planner` picks. The planner may now return several folders when the ticket names work in several repos.
  Two or more repos switch Start to a multi-repo folder.
- **Setting:** `settings.multiRepoFolder`, default `~/git/multirepo_projects`, Settings → Start.
- **The format,** as found on 2026-12-07: one folder per project (`admin_dashboard_math_facts`, `app-parent`), holding a
  symlink per repo named after it (`dippr -> /Users/<owner>/git/dippr`), sometimes a real clone instead, and often notes
  and a `.claude/settings.local.json`.
- **Covering:** a project folder covers a repo when one of its entries (symlink or folder) resolves to a git repo whose
  `origin` is that repo, or, failing an origin, whose name is the repo's name. A folder that covers every needed repo
  matches; among several, the fewest extra repos wins, then the most recently changed (builder's call). The usual
  confirm follows: "Open Claude in ~/git/multirepo_projects/app-parent?"
- **None matches:** the confirm reads "No project folder links acme/web and acme/api. Create one?" with a name field and
  **Create**, plus Select Path and No (owner: the owner names it). The name must be one path segment
  (`[A-Za-z0-9._-]+`) that does not exist yet. Create makes the folder and one symlink per repo to its local clone
  (found among the repo folders by origin), then opens Claude there. A needed repo with no local clone stops Create
  with "acme/api isn't cloned under ~/git, ~/src, ~/git_personal." Sagelight writes nothing else into the folder.
- A multi-repo folder is not saved to Saved folders: saved under the Jira project, it would become the fallback for
  every ticket in that project. Start finds the right folder by its links each time (builder's call).
- Single-repo Start is unchanged.

### 6.5 Slack certainty

- **What it reads** (owner chose the builder's proposal): today's sources (DMs, @mentions, the on-call channels and
  the review channels) plus threads the owner has posted in. No new channel setting. The review-channel filters that
  stopped one run returning 38 of 40 items from `gg-devs` stay as rules; certainty only orders what the scout finds.
- The scout reports each message it keeps with `certainty` (0–100) and a one-line `certaintyReason` (owner). Anchors for
  the agent prompt (owner gave the first two):

  | Certainty | Message |
  |---|---|
  | 100 | DM to the owner, or an @mention of the owner, unanswered |
  | ~95 | A thread where people address the owner by name or reply to the owner, unanswered |
  | ~85 | An unanswered on-call question in an on-call channel; a review request in a review channel that names the owner |
  | ~75 | A question in a thread the owner took part in |
  | ~60 | A question in a review channel the owner is likely to know |
  | < 25 | Not reported by the scout; Intake shows only messages above the threshold (default 50) |

  The owner may retune the anchors in `resources/agents/slack-scout.md` (builder's call on the exact wording).
- **Slack confidence threshold** (owner, added 2026-12-07): a setting, `slackCertaintyThreshold`, Settings → Slack,
  0–100, default 50. Intake shows a Slack message only when its certainty is higher than the threshold (owner: "higher
  than"). It is a display rule in the renderer, so a change applies at once without a refresh (builder's call). The
  scout reports what it scores 25 or more, so lowering the threshold to 25 shows more without a new run; a Slack item
  stored before certainty existed has none and always shows (builder's call). This replaces the fixed "under 50 dropped".
- Existing flags (`onCall`, `reviewRequest`, `mention`) stay, so focus groups keep working.
- The row shows the certainty as a small badge ("95%"), with the reason in its hover popover.
- **Pinned group:** a new group at the very top of Intake, above the focus groups, holding messages at 80% or more,
  highest first, then newest (owner: "jump at the top"; the group is the builder's call). Below 80%, the prioritizer
  gets the certainty as one more signal.
- The wider read costs more turns: raise the scout's turn limit as needed and record one measured live run in the
  decision log (builder's call).

### 6.6 The prompt bar

- A single-line field at the bottom of Intake, above the key hints, prefixed "> " (owner). Enter sends; Escape blurs;
  while it runs, the field is read-only, a spinner shows, and **Stop** aborts. A focus shortcut (`/`) is the builder's
  call.
- Main runs one `intake-assistant` agent per prompt (new file in `resources/agents/`), on the fetch model, read-only:
  the Jira search and issue tools, and the Slack search, channel, thread and user tools. It gets today's date and a
  compact list of the current Intake (id, kind, key, title, rank), so it can answer about Intake and avoid adding
  duplicates. GitHub look-ups come only from that list in this version (builder's call).
- Output (zod): `answer` (plain text, short paragraphs and lists) and `add`, a list of items, each a Jira issue (key,
  title, summary, url, status) or a Slack message (channel id, ts, channel, sender, ask, url), validated with the
  scouts' id rules. Anything that fails validation is dropped and the answer says how many were dropped.
- **Added items** are stored in a new SQLite table with the item and when it was added, and merged into every snapshot
  until the owner removes them. When a refresh returns the same item, the fresh copy wins and it stays added. They show
  in the Pinned group, newest first, above the 80%+ Slack messages, with an "added" badge. The row's **+** offers
  **Remove from Intake**; Park and Snooze work as on any row.
- **The answer** shows in a panel above the bar, scrolling past about a third of the window, with a close button, and
  ends with "Added N items to Pinned." when it added any. A new prompt replaces it.
- With `SAGELIGHT_CLAUDE=off` the bar says Claude is off and runs nothing. Unit tests use a fake runner.

## 7. Settings added

| Setting | Section | Default |
|---|---|---|
| `prRequestChannel` (Primary PR request channel) | GitHub | empty |
| `multiRepoFolder` | Start | `~/git/multirepo_projects` |
| `slackCertaintyThreshold` (Slack confidence threshold) | Slack | 50 |

## 8. Left to the builder

Component structure, palette values, the popover component, exact agent prompts within the rules above, SQLite schema
and migration, IPC names, the scout's turn limit, and the e2e coverage for each piece (each needs at least one
end-to-end test in background mode).
