# sagelight-ide
AI-Assisted custom IDE.

## Quick Start Guide

Sagelight runs on Apple Silicon Macs (M1 or later). It ranks your Jira tickets and GitHub PRs in one list, **Intake**,
and opens Claude Code on any of them in the right repo.

### Before you install

1. Install [Claude Code](https://claude.com/claude-code). Run `claude` in a terminal once and log in.
2. Install the [GitHub CLI](https://cli.github.com) and run `gh auth login`.
3. For Jira, either create an [Atlassian API token](https://id.atlassian.com/manage-profile/security/api-tokens) (setup
   asks for it), or connect Atlassian under claude.ai → **Settings → Connectors** so Claude reads Jira for you. The
   token is faster.

### Download and install

1. Download `Sagelight-IDE-<version>-arm64.dmg` from the latest
   [release](https://github.com/sabruka/sagelight-ide/releases/latest).
2. Open the DMG and drag **Sagelight IDE** into **Applications**.
3. Open Sagelight from Applications. macOS says **"Apple could not verify 'Sagelight IDE' is free of malware"**, because
   Sagelight is not notarized by Apple. Click **Done**, then open **System Settings → Privacy & Security**, scroll to
   **Security**, and click **Open Anyway** next to "Sagelight IDE was blocked". Confirm with your password. You do this
   once; later launches open normally.

   From a terminal instead: `xattr -dr com.apple.quarantine "/Applications/Sagelight IDE.app"`, then open it.

### Set up Sagelight

The first launch opens **Set up Sagelight**. Each step checks or asks for one thing; **Skip for now** moves on.

1. **Claude Code**: checks it is installed and logged in. **Check again** after you fix it.
2. **GitHub**: checks `gh` is logged in.
3. **Jira**: your site (`yourcompany.atlassian.net`), email and API token. **Test connection** confirms them.
4. **Your code**: the folders your clones live in (default `~/git`, `~/src`). Sagelight finds the git repos one level
   down. **Add folder…** picks another.
5. **How Start opens Claude**: **Workspace** (a tab inside Sagelight), **Herdr** or **iTerm**, and an optional Claude
   skill to run on a ticket. Left empty, Start asks Claude to read the ticket and propose a plan.
6. **Done**: lists what is set up and what you skipped, with **Fix in Settings** beside each gap.

**Skip setup** jumps straight to Intake. **Settings → Prerequisites → Run setup again** brings it back.

### Use it

1. Press **Refresh** at the top of **Intake**. Sagelight pulls your tickets and PRs and ranks them, most urgent first.
   A green dot marks what you are working on.
2. Select a row to see its buttons: one primary action, with a **+** beside it for the rest.
3. Press **Start** on a ticket. Sagelight picks the repo and asks **Open Claude in ~/git/web?** **Yes** opens Claude
   Code there on the ticket; **Select Path** picks another folder and remembers it for that project.
4. On a PR someone asked you to review, open its **+** and pick **Review with Workspace** (or Herdr, or iTerm). Claude
   opens on the PR in a session named **Review Request: PLAT-482** and lists what it would change. It posts nothing to
   GitHub. A PR nested under a ticket with a Claude session open asks that session instead.
5. Come back to an open session with **Resume** (or **Resume Review** under a PR's **+**).
6. Merge an approved PR with **Merge**, or move a ticket along with the **+** (**Move to In QA**, **Assign To…**).
   When comments wait on your own PR, it leads with **Review Comments** instead, which has Claude answer them.
7. Ask about your work in the **>** bar at the bottom (press `/`): "what is waiting on me?".

The sections below cover each part in detail. Change anything later in **Settings**.

### Update

Download the new DMG and replace the app in Applications. Your settings and Intake stay in
`~/Library/Application Support/Sagelight`.

## Development

Needs [nvm](https://github.com/nvm-sh/nvm) (the repo pins Node 24 in `.nvmrc`), [Claude Code](https://claude.com/claude-code) signed in, and the GitHub CLI (`gh`) signed in.

```
make run
```

`make run` installs dependencies on first use, then starts Sagelight in development mode. On macOS, after you quit it, its Dock
tile starts it again the same way (`make run` in the folder you last ran it from; output in
`node_modules/.sagelight-dev/dock-launch.log`), instead of Electron's welcome page.

### Releasing

1. Bump `version` in `package.json` and commit.
2. `make dist-mac` (or `make dist`, which builds every supported platform: macOS for now). On a clean checkout on an
   Apple Silicon Mac, it runs typecheck, lint and the unit tests, builds
   `dist/Sagelight-IDE-<version>-arm64.dmg`, then mounts it and runs the packaged app's self-test in the background.
   It prints the DMG's SHA-256.
3. On GitHub, draft a release with tag `v<version>`, attach the DMG, and paste
   [docs/release-notes-template.md](docs/release-notes-template.md) as the notes.
4. Add a line to [Version History](#version-history).

The DMG is ad-hoc signed, not notarized: there is no Apple Developer ID. That is why installers need **Open Anyway**.

## The "> " prompt bar

The field at the bottom of Intake asks Claude about your work (press `/` to focus it): "what is waiting on me?", "is
PLAT-482 blocked?", "add the thread where Dana asked about the rollout". Claude reads Jira and Slack through your
connectors, never writes to them, and answers in a panel above the bar. When you ask it to add a ticket or message, it
lands in **Pinned** with an **added** badge and stays across refreshes until you pick **Remove from Intake** in its **+**
menu. **Stop** ends a question that runs long; one question runs at a time.

![The prompt bar's answer](docs/screenshots/intake-prompt-answer.png)

## Add a Ticket/PR

**Add a Ticket/PR**, right of the filters, takes a GitHub PR link or a Jira key (`PLAT-123`, any case, or a ticket
link) and adds that row to **Pinned**, pinned, without a Claude run: the PR is read through `gh`, the ticket through the
Jira API, so adding a ticket requires Jira API setup (Settings → Jira). Your own PR comes in as yours, anyone else's as
a review. A merged or closed PR, an issue link, or a key Jira does not know is refused with the reason under the field.
Like rows Claude adds, it stays until **Remove from Intake**. Rows with a green dot (open PRs, tickets you have under
way) still lead Pinned, as they lead every group.

## Slack certainty and Pinned

**Slack is off for now.** Its review requests ranked above all other work, and the fixes below did not fix it in
practice. `SLACK_SHOWN` in `src/shared/domain.ts` turns Slack off
(no Slack scan; Slack messages, the Slack chip and the Slack filter hidden; messages you add still show). The causes,
and their fixes:

- People approve and merge on GitHub without answering in Slack, so a review request looked unanswered for a week. Now
  the scout gives each review request's PR link, and Sagelight asks GitHub (`gh pr view`, no Claude usage). It drops the
  request when the PR is merged or closed, when you already reviewed it (unless GitHub asks you again), or when a person
  approved it and neither GitHub nor the message asks you by name. Reviewers you ignore in Settings → GitHub don't
  count as approvals.
- Claude's ranking counted every review request as blocking. Now only reviews asked of you (a PR requesting your review,
  a DM, an @mention) are; requests and questions posted to a channel rank below your own started tickets and open PRs.
- A scout score of 80 pinned a message even when it was asked of the whole team.

The Slack scout scores each message by how sure it is the message needs you, 0–100, with a one-line reason: an
unanswered DM or @mention scores 100; a question in a review channel you might know, about 60. Each Slack row shows the
score as a badge (**95%**); hover it for the reason. A DM or @mention scored 95% or more sits in **Pinned** at the top
of Intake, above the focus groups, surest first; a message asked of a channel never does.

**Settings → Slack → Slack confidence threshold** (default 50) hides Slack messages at or under it. The scout reports
everything it scores 25 or more, so lowering the threshold shows more without a new refresh.

## What you're working on

A green light left of a row's rank marks what you're actively working on: a Jira ticket assigned to you that has started
and isn't done (In Progress, In Review, QA…), a PR you wrote or are asked to review, a Slack message you added or pinned
yourself (not one Intake pinned for you), and anything with a Claude session still open from Start or QA.

## Related tickets and PRs

A Jira ticket and the PRs whose title or branch names its key (`PLAT-482 Fix login`, `plat-482-fix-login`) share a
single coloured outline, drawn around the whole group, and sit together in Intake, where the highest-ranked of them would be. When one of them is pinned, the whole set sits under **Pinned**, after it. They stay separate rows: a
ticket can have several PRs in several repos.

## Start: open Claude on an item

Each Jira ticket, Slack message and PR in Intake leads with one primary button, "Label ▷", with a **+** joined to its
right for the row's other actions. Enter runs the primary button too.

| The row | Primary button |
| --- | --- |
| A ticket **In Review** whose linked PR is approved by a person and GitHub would merge | **Merge PR** |
| A **Done** or **Won't Do** ticket you added (Resume, when a session is open, moves to the top of its **+**) | **Remove from Intake** |
| A Claude session for it is still open in your worker app | **Resume** |
| A ticket **In QA** | **QA** |
| Anything else | **Start** |

Start and QA open Claude Code in your worker app. Pick it in **Settings → Start**: a new tab in **iTerm**, a new Space
in **Herdr** (the app, driven through `herdr-app`, which must be open), or a new Space in Sagelight's own **Workspace**
tab. The app manages the session and its status; the app comes to the front on the new tab or Space.
To open one item somewhere else, pick **Start with iTerm**, **Start with Herdr** or **Start with Workspace** (QA: **QA
with …**) at the end of the row's **+**; Settings keeps the default, and Resume finds the session where it opened.

1. Select the row and press **Start** or **QA**.
2. Sagelight asks Claude which repo fits the item, from the git repos one level down in **Repo folders** (default
   `~/git`, `~/src`). Folders you picked before (**Saved folders**) are hints, and the fallback when
   Claude can't run.
3. The row asks **Open Claude in ~/git/web?** **Yes** opens it. **Select Path** picks another folder, saves it for the
   ticket's project, and opens Claude there. **No** drops it.
4. Start on a Jira ticket runs the **Pick-up skill** with the key, such as `claude "/my-skills:pick-up PLAT-482"`.
   With no skill set, it asks Claude to read the ticket and propose a plan before changing anything. QA runs the **QA prompt**, with `<TICKET>` replaced by the key. Start on a Slack message runs a prompt
   Claude writes from the message; when Claude can't, the message goes to Claude in a brief file instead.

**Work across repos.** When a ticket's PRs in Intake (or Claude's pick) span two or more repos, Start opens Claude in a
project folder under **Multi-repo folder** (default `~/git/multirepo_projects`) that links them all: a folder holding a
symlink per repo, such as `orders/web -> ~/git/web`. The row asks **Open Claude in ~/git/multirepo_projects/orders?**
When no folder links them yet, it reads **No project folder links acme/api and acme/web. Create one?**: type a name and
press **Create** (or Enter) to make the folder, link each repo's local clone in it, and open Claude there. Sagelight
writes nothing else into the folder, and never saves it to Saved folders.

**Project folders come first.** Claude also sees every project folder under **Multi-repo folder**, with the repos each
links, and picks one when it's about the item (its name matches the work, or it links the item's repo). A project folder
it picks always wins over a plain repo, even for work in one repo.

Sagelight blocks no tools in the sessions it opens: your own Claude settings decide what a session may run.

Every session Sagelight opens is named with `claude --name`, so its prompt box, the `/resume` picker and the terminal
title say what it is for: **Sagelight IDE: In Progress: PLAT-482**, with the ticket's Jira status as it opened (Start or
QA when it has none); **Sagelight IDE: Review Requested: PLAT-482** for a review and **Sagelight IDE: Review Comments:
PLAT-482** for Review Comments (or the PR, when it names no ticket); **Sagelight IDE: Slack: <message>** for a Slack
message. The tab or Space keeps its own short name (`PLAT-482`), which
Resume finds it by.

**Resume** shows while the session is open, and switches to it. Intake checks every 10 seconds and whenever its window
comes back to the front. In Herdr, a session is a Space with the name Sagelight gave it (`PLAT-482`, `QA PLAT-482`)
running Claude Code. In iTerm, it is the tab Sagelight opened, while it still runs `claude`. In the Workspace, it is the
Space Start opened, even after its Claude ends: Resume there reopens the conversation.

A PR nested under a ticket with a Claude session open shows **Resume PLAT-482**, with no **+**, left of its own primary
button, whatever the ticket's own row leads with (Merge PR on a ticket In Review, say): it switches to the ticket's
session, the one whose Claude still runs first, then the latest.

**Row buttons.** **Settings → Intake row buttons** shows or hides each row's **Move up / down** (Bump), **Pause** (Park),
**Pin** and **Schedule** (Snooze) buttons. A hidden button's shortcut (u, d, p, Shift+P, s) still works.

### Workspace

With **Workspace** as the worker app, Start opens Claude in a Space of its own on the **Workspace** tab, named for the
item (`PLAT-482`), in the folder Start picked.

- The left column lists every Space with what its Claude is doing: **Working**, **Needs you** (Claude asked for
  something), **Done**, **Idle**, or **Ended**. Sagelight learns it from Claude Code hooks it passes to that session only
  (`--settings`); your own Claude settings are untouched.
- A chime plays when a Space turns **Done** (Glass) or **Needs you** (Ping), whichever tab you're on. Several at once
  make one chime. Turn it off in Settings → Workspace.
- In a terminal, **Shift+Enter** starts a new line in Claude's prompt instead of sending it.
- Claude is the Space's first tab. **+ Terminal** opens your shell in the same folder beside it. The × on a tab ends it.
- Terminals run while Sagelight does; quitting ends them. Sagelight remembers each Space's folder and Claude session,
  so after a restart the Space shows **Ended** and **Resume** runs `claude --resume <session>` there.
- **Close Space** ends its terminals (asking first while any runs) and forgets it.

**Merge PR** finds the PR whose title or branch names the ticket's key (`plat-482-fix-login`), among the PRs in Intake,
and asks to confirm before it merges with the repo's first allowed method.

On macOS, the first iTerm launch asks you to let Sagelight control iTerm.

### PR rows

**A PR's Claude actions go to its ticket's session.** When a PR's title or branch names one ticket in Intake (the ticket
it nests under) and a Claude session is open on that ticket, Review and Review Comments go into that session as your next
message instead of opening another: whatever the session was opened for (Start or QA), whatever the ticket's row leads
with, the session whose Claude still runs first, then the latest. The **+** and the hover say so (**Review in
PLAT-482's Session**). How the message gets there depends on the app the session is in:

- **Workspace**: Sagelight types it into Claude's prompt once Claude's turn is over, and switches to the Space. While
  Claude works, the row says so and sends nothing. Anything left typed in Claude's prompt goes out with it. A Space
  whose Claude ended reopens the conversation with it.
- **iTerm**: Sagelight switches to the tab and types the message into Claude's prompt, then Enter, once Claude's turn
  is over. While Claude works, the row says so and sends nothing: an Enter typed into a busy Claude could answer its
  permission prompt. Anything left typed in Claude's prompt goes out with it. Sagelight learns where Claude is from the
  Claude Code hooks it adds to each tab it opens, as in the Workspace (`--settings`, writing to
  `launches/<launch>.jsonl` in its profile). Where it can't tell, it types nothing: it switches to the tab and puts the
  message on your clipboard, and the row says **Paste the message into Claude in iTerm**. That covers a tab opened
  before Sagelight added the hooks, a Claude still starting, and one ended and started again by hand.
- **Herdr**: Sagelight switches to the session and puts the message on your clipboard; the row says **Paste the
  message into Claude in Herdr**. `herdr-app` can't type into a terminal.

With no session open on the ticket, or on a PR naming no ticket (or two), each action opens its own session as before.

A PR someone asked you to review offers **Review with iTerm**, **Review with Herdr** and **Review with Workspace** first
in its **+**. Sagelight picks the PR's repo as Start does, then opens Claude on the PR in a session named for the ticket
the PR names, **Review Request: PLAT-482** (or for the PR, **Review Request: acme/web#9**, when it names none). Claude
reads the description, the ticket and the diff, and lists what it would change, most serious first; it posts nothing to
GitHub until you say so. While the session is open, **Resume Review** takes the place of the three; while one is open
on the ticket it nests under, **Review in PLAT-482's Session** does.

A PR leads with **Merge**, with the repo's first allowed method; the **+** offers the other methods, **Copy Review
Request Message** on every PR, and, on your own PR, **Close without merging**. Copy Review Request Message puts the PR
title, linked to the PR, on your clipboard, and the row says where to paste it: your **Review channel** (Settings →
GitHub, empty by default), or just Slack when none is set. You post it yourself, so it goes out as yours. When GitHub would
refuse the merge, Merge is disabled and hovering it says why. Your own draft leads with **Mark Ready for Review**
instead: after you confirm, Sagelight runs `gh pr ready` and copies the same review request message.

The same **Review channel** is read on each Claude refresh: a PR someone asked to have reviewed there in the last 48
hours (you included, answered or not) shows **Review requested** beside **Needs approval**. The badge goes 48 hours after
the latest request. Click it to open that request's Slack message; a request recorded before this, or one Slack gave no
link for, shows the badge without the link.

Sagelight also tells you when comments wait on a PR's author: on your own PR once it is out of draft, approved or not,
and on any approved PR. It reads the PR's unresolved review threads, reviews with something to say (more than "LGTM")
and conversation comments, bots' included; one counts until the author reacts to it, replies after it, or, for a
thread, resolves it. Reviewers you ignore in Settings → GitHub don't count: add a noisy bot there to leave it out. The
row shows **N unanswered**, its details name who left them, the merge confirm repeats it, and your own PR ranks like one
with changes requested.

**Review Comments.** Your own PR with comments waiting on you leads with **Review Comments**. What led before moves to
the top of its **+**: every merge method, Merge disabled with its reason, or Mark Ready for Review; `m` still merges. It
asks Claude to look at each unresolved, unanswered comment on the PR and judge it: agree, make the change and push, or
say why not, with a thumbs-up or thumbs-down for a bot; to give a bot or GitHub Actions comment with nothing to
answer a thumbs-up reaction, without replying, so it stops counting as unanswered; and to stop and ask you when unsure. Where it runs:

- Nested under a ticket with a Claude session open, it goes into that session (see **A PR's Claude actions go to its
  ticket's session** above); hovering it names the ticket.
- With none open there, it opens a new session the way Start does: Sagelight picks the PR's repo, asks **Open Claude
  in ~/git/web?**, and names the session for the ticket the PR names, **Review Comments: PLAT-482** (or for the PR,
  **Review Comments: acme/web#9**). Pressed again while that session is open, it goes into it the same way, typed in
  the Workspace or iTerm, or copied for Herdr; **Resume Review Comments** in the **+** switches to it.

Close without merging asks first: **Close PR** closes it, **Close PR with Comment** opens a box for a comment that GitHub
posts on the PR as it closes (`gh pr close --comment`; ⌘↵ sends it), and **Cancel** closes nothing.

### Ticket rows

A Jira ticket's **+** offers **Close Ticket as Won't Do**. It opens a box for a comment, which is required; **Close as
Won't Do** (or ⌘↵) has Claude, through your Atlassian connector, post the comment on the ticket word for word and then
move it to the Won't Do status. That run may do nothing else: no other ticket, no edit, no other status. The ticket
leaves Intake once Jira confirms. **Select Path** in Start's folder confirm opens the folder picker at the folder Claude
suggested.

Every Jira ticket's **+** also offers **Assign To…**. It reads the ticket's sprint board and offers **Unassigned** first,
then everyone on the board; picking one writes the assignee through the Jira API (Claude as fallback) without moving the
ticket, and **Unassigned** clears it. **Move to In QA and Assign** offers **Unassigned** too: it moves the ticket and
clears its assignee, while **Move to In QA without assigning** leaves the assignee alone.

The **+** also steps a ticket along **Backlog → Selected for Development → In Development → In Review → In QA → Done**,
offering only the steps next to where it is: **Move to Selected for Development** and **Move to In Development** going
forward, and **Move back to …** one step going back (a Backlog ticket has no step back; a Done ticket only goes back to
In QA; Won't Do, Icebox and statuses Sagelight doesn't recognize get none). These steps go through the Jira API only,
using whichever transition Jira offers to that status; if the workflow allows none, the row says where the ticket can go
instead. Until the Jira API is set up (site, email and token in **Settings → Jira**), or for a ticket on another Jira
site, they show greyed out with "Requires Jira API setup (Settings → Jira)". **Move Ticket to In Review**, **Move to In
QA** and **Close Ticket as Done** work as before, with Claude as the fallback.

**Status translations** has a row each for **Backlog** (To Do, Open, New…) and **Selected for Development** (Ready for
Dev, Ready); both count as not started. Names saved under the old To Do row are sorted into the two automatically, and
In Development counts as In Progress.

## Planning

The **Planning** tab tracks a feature from pitch to maintenance. Each project is a board of steps (Feature Pitch, Plan /
PRD, Design, Technical Design / RFC, Development, Testing / QA, Release, Maintenance) joined by arrows, and each step is
in one of five states: **Not Started** (grey), **In Progress** (yellow), **Blocked** (red), **Completed** (green) or
**Not Needed** (faded grey-green). Each step shows the date it entered its state.

1. **New project**: paste a Jira epic (key or link), a PRD (Google Doc), an RFC (Confluence page) or a design link, and
   **Look up**. Sagelight uses the epic the link is, else the epic the PRD links, else epics Jira finds by the title, else
   offers to create one: edit its name and project, then confirm. RFC and design links found in the PRD, the RFC page or
   the epic's description are offered; tick the ones to keep. **Create project**.
2. **States**: each step finds its own state from the PRD's status, the RFC page's status, whether a design link exists,
   the epic's status, its QA tickets, or the step it follows. A ticket counts as QA only when it is labelled `QA` or
   titled `[QA]` or `QA:` (both editable); a QA status such as In QA only tells that a QA ticket has started, so a dev
   ticket passing through In QA never counts.
   Click a step to set its state by hand (**Not Needed** asks first); **Back to detected** hands it back to its detector.
3. **Reads**: the project re-reads its sources when you open it (each visit to the tab), when you add a link or attach
   an epic, every 5 minutes while the tab and the window are shown (paused while the window is hidden, with one read on
   coming back), and on ↻. The PRD is a Claude run, so only ↻ always reads it: the rest read it only when it has not
   been read or its last read, good or failed, is 30 minutes old. A new project starts with what **Look up** read, so opening it
   reads neither the PRD nor the epic again. Adding a link while a read runs queues one more read after it. The
   epic and its child tickets (`parent = KEY`) come from the Jira API, with Claude as fallback when the API is
   unavailable; the RFC from Confluence's API on the same site and token; the PRD from Claude through your Google Drive
   connector (the `prd-reader` agent, allowed to read that one file). Design links are never opened.
4. **Editing the flow**: hold a step for a second, then drag it. **Add node** adds a step; **Edit node** (in a step's menu)
   renames it, changes its detector and match words, adds and deletes its arrows, or deletes it. Drag from a step's right
   handle to another to draw an arrow; an arrow that would make a loop is refused. Click an arrow to delete it.
5. **Files**: each project is `<EPIC>_<snake_case_title>.json` in **Settings → Planning** (`~/Documents/Sagelight
   Planning` by default); attaching an epic renames the file. **Delete project** removes the file after a confirm.

## Factory

The **Factory** tab, between Planning and Workspace Maintenance, shows your work as pets moving through the team's flow:
five circles, **Intake → In Development → In Review → In QA → Shipped**, spread round the floor as a loop.

1. **Work items**: each Jira ticket with the PRs naming its key, each PR naming no ticket, and each Slack message. Alerts
   stay out, and so does anything you parked or snoozed. Each one gets a colour of its own, picked from its key, so it
   keeps it across restarts; its pets wear that colour.
2. **Where it stands**: a ticket sits where its status says: Backlog and Selected for Development in Intake, In Progress
   in In Development, In Review, In QA, and Done in Shipped. Won't Do and Icebox leave. A PR on its own is In Review,
   or In Development while it is a draft. A Slack message you added or pinned, or have a session open on, is In
   Development; any other waits in Intake.
3. **What it looks like**, by its Jira issue type and how far it has come:
   - a story, task or any other ticket that isn't a bug: a pile of **materials** in Intake and In Development, a
     **box** in In Review, and a **shiny box** in In QA and Shipped;
   - a bug: a **sick face** with a thermometer in Intake and In Development, a **resting face** under an ice pack in In
     Review, and a **happy face** in In QA and Shipped;
   - a PR on its own, a Slack message, or a ticket whose type isn't known: a brown **package** everywhere. A PR under a
     ticket takes the ticket's type.
4. **What its pets do**:
   - none: nobody has picked it up yet, or it shipped;
   - **carrying**: a Workspace Claude is working on it, so a crew of one to three pets walks loads of it over to the
     next area and back, each trip along a fresh curving path, holding the load out on the way there and coming back
     empty-handed. The loads are its next look, so a story's crew carries boxes out of In Development and shiny boxes
     out of In Review, and they pile up inside the next area, on the side facing the crew. Its key picks the crew's
     size, so it stays the same between refreshes, and there is at least one pet for each Claude working on it;
   - **playing**: a session is open on it but its Claude isn't working (waiting on you, done or idle), or it is open in
     iTerm or Herdr, which only say a session is open. Two pets play with it, one either side, facing it;
   - **waiting on someone else**, one pet idling by it: someone else holds the ticket, or all that's left is your PR
     waiting on reviewers (no approval, no changes asked for, no comments waiting on you);
   - **idle**, one pet idling by it: it's yours, with no session open.

5. **Hover** any of its pets, or it when it has none (or tab to it), to see at once its key, its status in Jira (a PR on
   its own: its state on GitHub), its title and what its pets are doing. A walking pet stops while you point at it.
6. **Click** any of its pets, or it when it has none, for the actions its row in Intake offers, in the same order: the
   primary (Start, QA, Resume, Merge, Review Comments…), then everything under its **+**, then **Show in Intake**, which opens Intake on
   its row. A ticket with PRs has a section for each, the ticket first. Each action works as it does in Intake: Start
   and QA ask you to confirm the folder, a merge or Won't Do asks first, a spinner shows while it runs, and what
   happened shows underneath. Escape or a click outside closes it, dropping anything it was asking.
7. **Move an area** by dragging its name; its circle and tasks come with it, crews walking to it follow it, and it stays
   where you drop it, across restarts and window sizes. **Reset layout** in the header puts every area back.
8. **A busy area**: everything resting in an area sits inside its circle, in rows. A busy area's circle grows, as far as
   the window leaves room for, then draws its pets and objects smaller, down to 60 %; past that, **+N** counts the
   rest, and hovering it lists them.

The pets are the one you picked in **Settings → Appearance → Pet**, or the slime with None. With reduced motion on, a
carrying crew stands still at the two ends of its walk.

## Workspace Maintenance

The **Workspace Maintenance** tab, after the Factory, shows what Claude leaves on disk, and clears the old parts:

1. **Claude worktrees**: the git worktrees Claude made in your repo folders (Settings → Start), with each one's branch,
   when it was last used and its size, and the total. A worktree counts as Claude's when it lives under
   `.claude/worktrees`, `.worktrees`, Claude's temp folder or `~/.claude`, or sits on a `worktree-agent-` or `claude/`
   branch; a sibling folder like `~/git/web-feature` on an ordinary branch is yours and isn't listed. Pick a number of
   days and **Clear worktrees older than N days**: after you confirm, Sagelight runs `git worktree remove` (never
   `--force`), so git keeps any worktree with changes and says why, and every branch stays. Worktrees whose folder is
   already gone are pruned.
2. **Claude temp files**: each session's folder in Claude Code's temp folder (`/private/tmp/claude-<uid>` on macOS),
   oldest first, with sizes. **Clear files older than N days** deletes the ones untouched for that long; a running
   session writes as it goes, so it is never that old.
3. **Docker**: `docker system df`, and **Remove unused images** (`docker image prune --all --force`) after a confirm.

Your Claude transcripts in `~/.claude/projects` are never touched.

## Pets

Pick a pet from the dropdown in **Settings → Appearance → Pet**: a slime with spindly arms, a puppy, a kitten, the
Slirdy (the nerdy slime girl from the VPets, in her oversized hoodie) or None. It sits in greyscale in the window's
top-right corner, as tall as the top bar and the page header together, showing the general state of your work:

- **playing** while any Workspace Claude is working, or for a moment after you click it;
- **asleep** once you have not typed, clicked, moved the pointer or scrolled in the window for five minutes, and no
  Claude is working; your next input wakes it;
- **idle** otherwise, including while a Claude waits on you.

Its tooltip says what it shows, such as "Slirdy · 2 agents working". In the Factory it does your work, in each work
item's colours.

Some pets are hidden until unlocked. Enter a key in the box under the dropdown and press Enter or **Unlock**: a key that
fits unlocks its pet and picks it, and stays unlocked after a restart. Keys ignore case and surrounding spaces.
`PET_KEYS` in `src/shared/pets.ts` holds the SHA-256 of each key, not the key, so reading the code doesn't give it away;
it is not a secret. Slosslady (the slime girl in a navy suit) is the first locked pet.

Each pet is drawn side-on in SVG, one file per pet in `src/renderer/features/pet/` (`slime.tsx`, `puppy.tsx`,
`kitten.tsx`, `slirdy.tsx`, `slosslady.tsx`), with two frames each for IDLE, MOVE (walking with its arms out, carrying),
PLAY (batting at something) and SLEEP (curled up, eyes shut, breathing), shown 400 ms a frame. Every fill and outline
is one of five paints, after the VPets' five bitmap layers: main (the body), light (a face, a belly, paws), ink,
shade (shadows, markings, hair) and shine (highlights). Outside the Factory they are four greys and black; in it,
each is a paint of the work item's hue, and ink stays near-black. A VPet picked before these pets reads as None,
except the VPet Slirdy, who comes back as this one, and Slosslady, who comes back once her key is entered.

The Slirdy and Slosslady are not drawn by hand: they are their original pixel frames from rpi_vpet, traced and
smoothed. `node scripts/trace-vpet/trace.mjs <id>` reads the copy of the pet's rpi_vpet file in
`scripts/trace-vpet/pets/` and rewrites `<id>.tsx`, each of the five layers becoming its paint; `--from
<rpi_vpet>/pets/<id>.json` refreshes that copy first. Change the script and rerun it rather than editing their paths.
They stand as in the originals, not side-on: the Slirdy walks with one sleeve forward and plays by batting at the
floor.

## Version History

<!-- One line per release, newest first: `- 0.2.0 (2026-12-20): what changed`. -->

- 0.2.0 (2026-12-22): the Factory tab, five pets in a dropdown (one more behind an unlock key) and a corner pet that
  shows how work is going, Cmd+click on terminal links, and fixes to the + menu, hover cards and the packaged terminal.
- 0.1.0 (2026-12-14): first release. Intake, Start, QA and Review in iTerm, Herdr or the Workspace, Planning,
  Workspace Maintenance, and a first-run setup.
