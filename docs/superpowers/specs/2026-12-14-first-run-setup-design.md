# First-run setup for people other than the owner

Status: for the owner's approval · Date: 2026-12-14 · Extends `2026-12-06-sagelight-ide-design.md`. "Owner" marks the
owner's decisions; "builder's call" marks proposals the owner may override.

## 1. Intent

Sagelight now ships as a macOS DMG (`make dist`, Apple Silicon only, ad-hoc signed, attached by hand to a GitHub
release) so people other than the owner can install it (owner). Who they will be is unknown (owner), so the app cannot
assume the owner's team, tools, Slack channels or skills.

Today a new install starts on Intake with the owner's defaults: Start opens Herdr (which they may not have) and runs
`/personal_scripts:pick-up-ticket` (a skill only the owner has). Settings → Prerequisites checks only that Claude Code
runs and `gh` is logged in. A first-time installer gets errors without being told what to set up.

The owner wants a setup helper that walks a first-time user through what Sagelight needs, one prompt at a time, each
with **Skip for now** (owner).

## 2. Goals, non-goals, anti-goals

Goals:

- A first launch on a new profile opens a step-by-step setup before the app, where each step checks its own result
  live and can be skipped (owner).
- New installs get neutral defaults instead of the owner's (owner).
- Setup can be run again from Settings (owner).
- The README and the release notes tell installers how to get past Gatekeeper (owner).

Non-goals:

- Slack. It is off (`SLACK_SHOWN` in `src/shared/domain.ts`), so the review channel and On-Call channels are not in the
  flow (owner).
- Installing anything for the user (Claude Code, `gh`). Setup checks and links; the user installs.
- Detecting Claude connectors (Atlassian, Slack) in the user's Claude account.
- Windows and Linux.

Anti-goals:

- The owner's profile changes: the owner must never see setup automatically, and no setting the owner sees today may
  change value (§5).
- A step that traps the user: every step can be skipped, and setup can be dismissed as a whole.
- Setup and Settings drifting apart: a step edits the same setting with the same editor Settings uses.
- Secrets (Jira token, Anthropic API key) reaching the renderer or a log; they keep going through the existing
  `setJiraToken` / `setApiKey` paths.
- Taking focus beyond the app's own window: no OS dialogs except the folder picker the user clicks for.

## 3. Approaches

1. **Full-window overlay on first launch (chosen, owner).** A renderer screen covers the app until setup is finished or
   skipped; its steps reuse the Settings editors and the Prerequisites checks. A settings flag records that setup is done.
2. A Setup tab in the top bar, shown until done. Rejected: the user can wander into Intake half set up, which defeats
   first-run guidance.
3. A separate setup window before the main one. Rejected: a second window's lifecycle, focus and IPC wiring for nothing
   the overlay lacks.

## 4. The setup screen

A full-window view in `src/renderer/features/setup/`, shown instead of the app shell while `settings.setupDone` is
false. Header: "Set up Sagelight", a step indicator (1 of 6), and **Skip setup** (marks setup done, goes to Intake).
Each step has **Back** and one forward button: **Next** while the step's check passes, **Skip for now** while it does
not (builder's call). Both move on; the label only tells the user whether the step is done.

```
 Set up Sagelight                                   Step 3 of 6 · Skip setup
 ─────────────────────────────────────────────────────────────────────────
 Jira
 Sagelight reads and moves your tickets through Jira's API.

 Site    [ acme.atlassian.net        ]
 Email   [ you@acme.com              ]
 Token   [ ••••••••••••              ]  Create a token ↗
         [ Test connection ]  ✓ Connected as You

                                   [ Back ]  [ Skip for now ]  [ Next ]
```

Steps, in order (owner):

1. **Claude Code.** Passes when `claude` is on PATH and logged in (builder's call: Start, in every worker app, runs
   the user's own `claude` from PATH, and the bundled binary always exists in a packaged app, so checking it proves
   nothing). Not installed: link to https://claude.com/claude-code. Not logged in: "Run `claude` in Terminal and log
   in". **Check again**. An Anthropic API key does not pass this step: it only reaches the background Agent SDK runner,
   never Start; it stays in Settings → Claude. How "logged in" is detected is the plan's first task (§6.1).
2. **GitHub.** The existing `gh` prerequisite check: not installed → link to https://cli.github.com; not logged in →
   "Run `gh auth login` in Terminal". **Check again**.
3. **Jira.** The existing `JiraSettings` editor (site, email, token, **Test connection**), plus a link to Atlassian's
   API-token page. The suggested site is worked out in the renderer from Intake's tickets, so on a first run it is
   usually blank; that is fine. Passes when Test connection succeeds (entering values without testing does not pass).
4. **Your code.** Repo folders (where Start looks for repos) and the multi-repo folder, with the folder picker.
   Passes once at least one repo folder exists on disk.
5. **How Start opens Claude.** Worker app: Workspace (built-in, preselected), iTerm, Herdr. The Start command (§5).
   Always passes; the user can change nothing and continue.
6. **Done.** A checklist of steps 1–4, each ✓ or ○ from its **live check** when Done is shown, not from the button
   pressed (builder's call): a user already logged in to `gh` who pressed Skip still sees ✓, and a re-run from Settings
   shows what is set up. Step 5 always shows its chosen worker app. A ○ item links to its Settings section. **Open
   Sagelight** marks setup done.

Steps save as the user edits, exactly as Settings does (each change goes through `sagelight.settings.update`), so
leaving setup half-way keeps what was entered.

**Run setup again**: a button in Settings (in the Prerequisites section's header, builder's call) sets
`setupDone: false`, which shows the overlay with current values filled in.

## 5. Settings changes

- **`setupDone: boolean`** in `AppSettings` and the stored schema.
- **First run** is a profile with no stored `settings` key (`kv.get('settings')` is undefined). It gets the new
  defaults and `setupDone: false`.
- **Existing profiles** (a stored `settings` object without `setupDone`): on load, fill any field the stored object is
  missing from **today's** defaults (kept as `LEGACY_DEFAULTS`), set `setupDone: true`, and write the result back once.
  The owner's values therefore stay exactly what they see today, and the owner never sees setup.
- **New defaults** (`DEFAULT_SETTINGS`), for new profiles only:

  | Setting | Today | New |
  | --- | --- | --- |
  | `terminalApp` | `herdr` | `native` (Workspace) |
  | `pickUpSkill` | `/personal_scripts:pick-up-ticket` | `''` (built-in prompt, below) |
  | `reviewChannel` | `gg-devs` | `''` |
  | `onCall.channels` | `['ask-grownups-growth-squad']` | `[]` |
  | `ignoredReviewers` | `['wott-pr-approver']` | `[]` |
  | `repoFolders` | `['~/git', '~/src', '~/git_personal']` | `['~/git', '~/src']` |

- **Start command**: `pickUpSkill` may now be empty. Empty means Start on a Jira ticket runs a built-in prompt,
  `Pick up <TICKET>: read the ticket, find the work it asks for in this repo, and propose a plan before changing
  anything.` (wording is the builder's call), with `<TICKET>` replaced by the key, the same substitution the QA prompt
  uses. A non-empty value must still match `SKILL` and runs as today (`<skill> <KEY>`). The Settings field and setup
  step 5 say "Leave empty to use Sagelight's built-in prompt."
- The dev seed (`src/renderer/dev/seed.ts`) keeps the owner's values; it is fixture data.

## 6. Main-process changes

### 6.1 Claude login check

Add a `claudeAuth` prerequisite (or extend the `claude` one, builder's call) that reports logged in / not logged in /
unknown, checked against `claude` on PATH (§4 step 1). The bundled binary has an `auth` subcommand, so candidate 1 is
likely; the PATH binary is the user's own version. Candidates, to try in this order, from a background process (no window, no
keychain prompt, `SAGELIGHT_BACKGROUND` rules):

1. `claude auth status` (if the bundled version has it), reading its exit code or output.
2. The Agent SDK's account information for a zero-turn query.

If neither works without a prompt or a paid model call, the step falls back to "Claude Code found" plus the
instruction to run `claude` once, and Intake's own refresh error remains the backstop. An API key saved in Settings
passes the step either way.

### 6.2 Prerequisites

`checkPrerequisites` gains the Claude login result; Settings → Prerequisites shows it too, so both screens show the
same checks.

### 6.3 Jira

No change: setup uses the existing `setJiraToken` and `testJira` IPC.

## 7. Install documentation

- **README**: an "Install" section above the development instructions: download the DMG from Releases, drag to
  Applications, first open gets "Apple could not verify…", go to System Settings → Privacy & Security → **Open
  Anyway**, or run `xattr -dr com.apple.quarantine "/Applications/Sagelight IDE.app"`. Requirements: Apple Silicon
  Mac, Claude Code, and the GitHub CLI; setup walks through the rest. The current "Installation Instructions" become
  "Development".
- **`docs/release-notes-template.md`**: the text the owner pastes into each GitHub release: the DMG to download, the
  Gatekeeper steps, and a "What's new" placeholder.
- **README "Version History"**: one line per release (owner fills in).

## 8. Testing

- Unit (Vitest): first-run vs existing-profile load (stored object missing, present without `setupDone`, present with
  it); `LEGACY_DEFAULTS` fill; empty `pickUpSkill` builds the built-in prompt with the key; the Claude login check's
  parsing.
- e2e (Playwright, background mode): a fresh `SAGELIGHT_USER_DATA` shows setup; Skip for now through every step reaches
  Done, whose marks match the sandbox's live checks (its fake `gh` is logged in, so GitHub shows ✓); Skip setup lands on
  Intake and does not show setup on relaunch; Run setup again shows it.
- Existing e2e specs (about 20) start on a fresh profile and would land on setup: seed `setupDone: true` in their
  profiles. `start.spec.ts` relies on the old `pickUpSkill` default: seed it or assert the built-in prompt.
- `make dist` then `scripts/verify-dmg.sh` still passes (the self-test runs on a fresh profile, so the window shows
  setup; the self-test's nav check must still find the top bar or be adjusted to accept the setup screen).

## 9. Left to the builder

- Visual design of the screen, within the existing component set (`Section`, `Field`, `Button`, `Icon`) and theme.
- Copy for each step, in the README's voice.
- Where the setup-done flag is checked (App shell vs a route), and how the step indicator looks.
- Whether step state (which steps were skipped) is kept in renderer state only (it is only shown on the Done step) or
  stored.
