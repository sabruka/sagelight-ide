# Rules for every Sagelight worker (read first)

Repo: /Users/nathan.pitre/git_personal/sagelight-ide. Design: docs/superpowers/specs/2026-12-06-sagelight-ide-design.md.
The owner asked for SOLID throughout.

## Setup
You are in a fresh git worktree. Run `git checkout <your branch>` (named in your area brief). The branch already
contains feat/v1 plus any earlier work on your area. Run `git log --oneline feat/v1..HEAD` to see what already
exists, and build on it rather than redoing it. Then `source ~/.nvm/nvm.sh && nvm use && npm ci`.
Never touch package.json dependencies: every dependency is installed. Commit in small units on your branch.
No Co-Authored-By lines, no push.

## NEVER take the owner's screen focus (hard rule; the owner was badly disrupted by this)
1. Never launch Electron visibly. `playwright.config.ts` sets `SAGELIGHT_BACKGROUND=1` (hidden window, no Dock icon,
   never focusable), so always spread `...process.env` into `_electron.launch`. Any other launch (`electron .`,
   a selftest, `electron-vite dev`, a packaged binary) must set `SAGELIGHT_BACKGROUND=1` too.
2. Every OS-level UI call in main (openExternal, openPath, folder picker, notifications, badge) goes through
   `src/main/platform/desktop.ts`. In background mode each call is only recorded to `<userData>/desktop-calls.jsonl`.
   The folder picker returns `SAGELIGHT_PICK_FOLDER`. ESLint rejects direct `shell.*`, `dialog.show*`,
   `new Notification` and `setBadgeCount` in src/main. Assert on the recorded calls in e2e.
3. Browsers for screenshots are headless only. No `open`, no `osascript`, nothing that brings an app forward.

## Shared files (do not edit unless your brief says so)
`src/shared/domain.ts`, `src/shared/ipc.ts`, `src/main/domain/ports.ts`, `src/preload/**`, `src/main/platform/**`.
If one blocks you, say so in your report. Do not work around it.

## Gates
`npm run typecheck && npm run lint && npm test && npm run test:e2e` must pass, plus your area bar.
Report: commits, output tails, live evidence, judgment calls, what the integrator must know, and the principles applied.
