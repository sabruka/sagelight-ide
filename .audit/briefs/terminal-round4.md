# Terminal in its own window; Start = /pick-up-ticket (branch feat/terminal-window, create it from main)

Owner's request, verbatim:
> Remove the terminal from the main window. Instead, when there's a JIRA ticket that can be picked up, clicking "Start"
> opens the terminal and runs the /pick-up-ticket skill with the ticket number.

Follow-ups. The owner chose "Jira-only for now": Start appears only on Jira tickets. Start and Hand off are removed from
other item kinds until a future "Work" tab exists. Asked which terminal app, they answered "I thought there was a .tsx
terminal extension?". So "the terminal" means our own xterm.js `TerminalPanel.tsx`, not an outside terminal app.

## Decided
1. **Main window.** Remove the bottom Terminal panel completely. Intake and Settings get the full height.
2. **Terminal window.** A second BrowserWindow shows the existing terminal UI (tabs, xterm, `+` menu with shell and custom
   commands) at full size. It loads the same renderer with a route or query parameter, e.g. `?view=terminal`.
   - Create it lazily on the first Start.
   - Start always shows it and selects the new tab. This is an explicit owner click, so bringing it forward is fine there.
   - Closing the window hides it; sessions keep running. Each tab's × still ends its session, and quitting the app ends all of them.
   - While sessions exist and the window is hidden, show a small "Terminal · N" button in the main window's top bar,
     right side. Clicking it shows the window again.
   - Every show/focus goes through `src/main/platform/desktop.ts`. In background mode (`SAGELIGHT_BACKGROUND=1`) the window
     is created hidden and never shown or focused; the call is only recorded, as the other desktop calls are. ESLint
     rules stay. Add a rule if needed so nothing in main calls `.show()`/`.focus()` on a window directly, outside
     desktop.ts and the existing main-window code.
   - Terminal events and IPC must reach the terminal window. Today they likely broadcast only to the main window; send
     to both, or to every window.
   - The window has the theme, the icon, and a title such as "Sagelight Terminal".
3. **Start = pick up the ticket.**
   - On Jira items only, Start (button and Enter) opens a Claude session in the terminal window running the owner's
     skill: argv `claude "/personal_scripts:pick-up-ticket <KEY>"`.
   - The skill lives at `~/.claude/commands/personal_scripts/pick-up-ticket.md`. The owner typed `/pick-up-ticket`, but
     their other skill was invoked as `/personal_scripts:slop-gauge`, so use the namespaced form. Keep it in one named
     constant with a comment.
   - Pass it the way briefs are passed today: argv after `--`, never shell text. Keep the session hooks (status, the
     notifications) and the existing `--disallowedTools` list.
   - cwd uses the existing resolver: workspace map for the Jira project key, then `<projectsDir>/<key>`, then the
     one-time folder picker.
   - The tab label is the ticket key.
   - Remove Start from every other item kind. Remove Hand off from non-Jira kinds and keep it on Jira (investigate),
     opening in the terminal window. Remove now-unused code paths: the brief-based Start for non-Jira items, and the
     review/fix-checks hand-off UI. Keep main-side code only when something still calls it; otherwise delete it.
4. **Never run the real skill or the real claude in tests.** The skill can write to Jira. e2e uses the sandbox fake
   `claude`, which echoes its argv. Assert the argv shows `/personal_scripts:pick-up-ticket PLAT-482` (or the fixture's
   key) in the terminal window. No live runs: spend $0.

## Bar
- Gates in common.md (base `main`; there is no feat/v1). If `source ~/.nvm/nvm.sh` is refused, put
  /Users/nathan.pitre/.nvm/versions/node/v24.20.0/bin first on PATH.
- e2e (background mode):
  - the main window has no terminal panel
  - Start on a Jira row creates the terminal window, records the show call, and runs the fake claude with the
    pick-up argv (read the terminal window's page through Playwright's `electronApp.windows()`)
  - closing hides it and the top-bar "Terminal · N" button appears; clicking it records a show
  - PR, Slack and alert rows have no Start
- Unit tests for the argv builder and the Start availability rule.
- Re-shoot the screenshots: Intake without the panel in all four themes, and the terminal window in default. Look at them.
- Update the design doc and README.
