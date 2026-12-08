# Renderer dev fake

`fake-api.ts` is a complete in-memory `SagelightApi` seeded with invented data (`seed.ts`). It lets you work on
the UI in a normal browser tab with no Electron, no main process and no accounts. Nothing in it opens a browser,
a folder or a terminal: `openExternal` and Start only log to the console.

`api.ts` exports the fake when `import.meta.env.VITE_FAKE_API === '1'`, and puts it on `window.sagelight` so the
console or a script can drive it (plan a launch, say). Production builds never set it, so the fake is tree-shaken
out.

## Run it

```sh
npx vite --config src/renderer/dev/vite.config.mjs
```

Then open http://localhost:5199 yourself. The server never opens a browser.

Pick a scenario with a query string:

| URL                    | What you get                                                               |
| ---------------------- | -------------------------------------------------------------------------- |
| `/`                    | 18 items across every kind (two alerts and an on-call question included), feedback, a parked and a snoozed item, one failing source, PRs in several merge states |
| `/?scenario=heuristic` | The same, ranked by the heuristic fallback, with the ranking banner        |
| `/?scenario=first-run` | An empty Intake; Jira and Slack need setup, GitHub is idle                  |

Refresh walks every source through `running` to `ok`, so each `SourceStatus` variant shows up across the scenarios.

Start on a Jira or Slack row shows the folder confirm after a short pause; the fake planner suggests the saved folder
for the item's key, or `~/git/<name>`. Yes and Select Path only log what they would open.

Merge (m) on a mergeable PR removes it from Intake for the rest of the session; a blocked PR shows why. Nothing
reaches GitHub.

To run the fake inside Electron instead, start `electron-vite dev` with `VITE_FAKE_API=1` and `SAGELIGHT_BACKGROUND=1`.

## Screenshots

```sh
node src/renderer/dev/screenshots.mjs            # every shot
node src/renderer/dev/screenshots.mjs settings   # just one
node src/renderer/dev/screenshots.mjs themes     # Intake and Settings in each theme
node src/renderer/dev/screenshots.mjs focus      # every focus on, Features collapsed; Settings → GitHub, Support, On-Call
node src/renderer/dev/screenshots.mjs intake-start-confirm   # Start's folder confirm on a Jira row
```

Serves the fake on its own port, drives it with headless Chromium (no window, no focus change) and writes
`docs/screenshots/*.png`. Each shot starts from a fresh load. If Playwright's headless shell is missing,
`npx playwright install chromium-headless-shell` fetches it into the Playwright cache without touching `package.json`.
