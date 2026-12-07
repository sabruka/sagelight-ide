# Renderer dev fake

`fake-api.ts` is a complete in-memory `SagelightApi` seeded with invented data (`seed.ts`). It lets you work on
the UI in a normal browser tab with no Electron, no main process and no accounts. Nothing in it opens a browser,
a folder or a terminal: `openExternal` and `revealFolder` only log to the console, and terminals echo what you type.

`api.ts` exports the fake when `import.meta.env.VITE_FAKE_API === '1'`. Production builds never set it, so the fake
is tree-shaken out.

## Run it

```sh
npx vite --config src/renderer/dev/vite.config.mjs
```

Then open http://localhost:5199 yourself. The server never opens a browser.

Pick a scenario with a query string:

| URL                    | What you get                                                               |
| ---------------------- | -------------------------------------------------------------------------- |
| `/`                    | 13 items across every kind, feedback, a parked and a snoozed item, one failing source |
| `/?scenario=heuristic` | The same, ranked by the heuristic fallback, with the ranking banner        |
| `/?scenario=first-run` | An empty inbox; Jira and Slack need setup, GitHub is idle                  |

Refresh walks every source through `running` to `ok`, so each `SourceStatus` variant shows up across the scenarios.

To run the fake inside Electron instead, start `electron-vite dev` with `VITE_FAKE_API=1` and `SAGELIGHT_BACKGROUND=1`.
