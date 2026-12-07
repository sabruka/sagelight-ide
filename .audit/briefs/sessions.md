# Sessions area (branch feat/v1-sessions)

Goal: terminals (node-pty + xterm.js), Claude sessions whose status comes from Claude Code hooks, a sessions list with
resume, hand-offs in git worktrees, and alerts plus a badge. Read design §6.8 and §6.11–6.13. Nothing exists yet on this
branch beyond feat/v1.

## You own (edit nothing else)
- `src/main/infra/{pty,sessions,workspace,handoff,alerts}/**` and `src/main/ipc/terminals.ts`.
- The composition.ts `terminals` import group and block. Drop its `void` lines once you use the bindings `settings`,
  `agentCatalog` and `itemLookup`. On this branch those are placeholders: `itemLookup` returns null, and
  `agentCatalog.core()` throws.
- `resources/hooks/**`, plus the one `extraResources` entry for `resources/hooks` in `electron-builder.yml`.
- `src/renderer/features/terminals/**` (TerminalPanel, SessionsList), `tests/e2e/terminals.spec.ts`, and unit tests
  next to your sources.
- One allowed shared edit: add `{ type: 'focus'; id: TerminalId }` to `TerminalEvent` in `src/shared/domain.ts`.

## Data shape
- `SessionManager` owns a `Map<TerminalId, TerminalSession>` and implements the TerminalsApi behaviour.
  `NodePtyHost` implements the `TerminalHost` port, using `$SHELL`, or PowerShell on Windows.
- Status is a pure `nextStatus(status, hookEvent)`:
  - `UserPromptSubmit` and `PreToolUse` → `working`
  - `Notification` → `needs-you`, with its message
  - `Stop` → `stopped`, with the outcome parsed from the last assistant line via `STATUS_LINE_PREFIXES`
  - pty exit → `exited`
  - shell and custom sessions stay `working` until they exit
- Hooks:
  - Claude sessions launch with `--settings <file>`, which registers 4 hooks. Each hook runs a script from
    `resources/hooks/` via `process.execPath` with `ELECTRON_RUN_AS_NODE=1`, so the owner needs no Node install.
  - The pty env carries `SAGELIGHT_TERMINAL_ID` and the events dir.
  - The script reads the hook JSON from stdin and appends one line to `<userData>/sessions/<terminalId>.jsonl`.
    One file per terminal means no shared writes. Main watches the folder.
  - On Stop, read the last assistant text from `transcript_path`.
- Executable: `claude` on PATH, falling back to `claudeExecutablePath()`.
  - Agent profiles: write the agent definition to a temp JSON file and launch with `--agents <file> --agent <name>`.
  - Resume uses `--resume <id>`.
- Briefs are written to `<userData>/briefs/<id>.md`. Launch with an argv array whose prompt only names that file, so
  item text never goes through a shell. Every brief asks for a final line starting `done:`, `blocked:`,
  `needs-decision:`, `failed:` or `quiet:`.
- `resolveCwd(item, settings, exists)` is pure. It tries `workspaceMap`, then `<projectsDir>/<repo name>`, then asks for
  a pick. A pick goes through `desktop.pickFolder` once, and the result is saved into `workspaceMap`.
- Hand-offs:
  - `investigate` runs read-only in the repo folder, with edit/write tools disallowed by CLI flags.
  - `review` and `fix-checks` (PRs only) run in a new `git worktree` under `<userData>/worktrees/`, with
    `gh pr checkout` inside it. The brief forbids commit, push and post.
  - The worktree is removed on kill unless it is dirty.
  - `execFile` everywhere.
- Past sessions live in your own file, `<userData>/sessions/past.json`, written atomically. `listPast` returns newest first.
- Alerts: on `needs-you`, or `stopped` with an outcome other than quiet, call `desktop.notify` with the one-line reason
  when `settings.notifications` is on. A click focuses the window and broadcasts `focus`. Call `desktop.setBadgeCount`
  with the number of sessions that are `needs-you` or stopped with `needs-decision`.

## UI
- TerminalPanel:
  - one xterm tab per live session (fit and web-links add-ons), kept alive across tab switches
  - auto-selects on `created` and `focus`
  - a "+" menu: Shell, Claude, custom commands, and "Shell in folder…"
  - closing a tab kills its session
- SessionsList: live sessions with a status dot and the stopped line, which focus their tab when clicked; past sessions
  sit under a divider, each with Resume.

## Bar
- Unit tests:
  - `nextStatus`: every prefix, plus no prefix
  - `resolveCwd`
  - briefs: `$(rm -rf ~)` reaches Claude verbatim with no shell involved
  - the hook script: pipe a fixture into it and assert the appended line
  - the past-sessions store
  - worktree add and remove in a temp git repo
- e2e (background mode): spawn a shell, type `echo sagelight-ok`, and see it in the xterm DOM. The list shows the
  session. Killing it removes the tab.
- Live check, real Claude at a few cents, run in a temp dir through the app:
  - prompt: `Reply with exactly: done: hello`
  - status goes `working`, then `stopped` with outcome `done` and line `done: hello`, driven by hooks
  - the recorded desktop calls show `notify` and `badge`
  - then resume it via `listPast` + `resume`

  Paste the evidence. The spawned `claude` runs in a pty, so it opens no window.
- Report the exact CLI flags used for each hand-off kind.
