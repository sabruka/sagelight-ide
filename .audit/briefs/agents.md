# Agents area (branch feat/v1-agents)

Goal: the owner's folder of markdown sub-agent definitions, parsed, watched, and edited in the Agents view. Design §6.7.

The branch already holds 4 commits from an earlier worker that was stopped: the parser, FsAgentCatalog with seeding and
watching, the IPC wiring and the master/detail Agents view. Audit that work against this brief, fix gaps (for example
`revealFolder` must use `desktop.openPath`), and finish the bar.

## You own (edit nothing else)
- `src/shared/agent-file.ts`: a pure `parseAgentFile(fileName, content): AgentFile` using `yaml`. Front matter is
  required. `name` and `description` are required. `tools` is a comma-separated string or a list. `model` is optional.
- `src/main/infra/agents/**`, `src/main/ipc/agents.ts`, and the composition.ts `agents` import group and block.
  Keep the `const agentCatalog: AgentCatalog` binding, because later blocks read it.
- `src/renderer/features/agents/**`, `tests/e2e/agents.spec.ts`, and unit tests next to your sources.

## Data shape
- Implement the `AgentCatalog` and `AgentFileStore` ports.
- The folder is `settings.get().agentsDir ?? <userData>/agents`.
- Seed the bundled defaults (`bundledAgentsDir()`) idempotently and never overwrite.
- Watch the folder with chokidar, keep an in-memory `Map<fileName, AgentFile>`, and notify listeners.
- `core(name)` returns the owner's valid file, or falls back to the bundled default. `extras()` returns the valid
  non-core agents.
- File names must match `^[a-z0-9][a-z0-9-]*\.md$`. Refuse anything that could escape the folder.
- IPC: list, save, remove, revealFolder, and the `changed` broadcast.

## UI
- The list shows name, description, model and tool chips, plus an error badge for invalid files.
- The editor is a monospace textarea with live validation from the shared parser.
- Save is disabled while the file is invalid. Delete uses an inline confirm (no `window.confirm`). New agent starts
  from a template. There is an Open folder action.
- Open in terminal calls `window.sagelight.terminals.spawn({ profile: { kind: 'claude', agent: name }, cols: 120, rows: 30 })`.
  That rejects until the sessions area lands, so show the error inline.
- Dark Tailwind matching the shell.

## Bar
- Unit tests:
  - the parser (valid, no front matter, no name, tools as a string and as a list)
  - seeding never overwrites
  - core falls back when the file is invalid
  - file-name rejection (`../x.md`, `x.txt`)
  - the watcher picks up an external edit, using a real temp dir
- e2e, background mode, temp `SAGELIGHT_USER_DATA`:
  - the 3 seeded agents are listed
  - an edit saved through the UI changes the file on disk
  - an invalid file written to disk shows its error badge
  - Open folder records an `openPath` desktop call
- Report: what the sessions area needs to launch `claude --agents <file> --agent <name>` for an agent in a custom folder.
