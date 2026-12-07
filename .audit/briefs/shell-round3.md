# Intake, top tabs, no sidebar (branch feat/shell-round3, create it from main)

Owner's requests, verbatim:
> 1. Remove ANY AND ALL MENTION OF THE REFERENCE TOOL FROM THE CODE AND DOCUMENTATION
> 2. Rebrand Inbox to Intake.
> 3. Move Intake, Settings to the top. Remove Agents and the other one, I'll re-add them later and change the agents in-code straight up.

Follow-up on 3. The owner picked "top bar tabs": `◆ Sagelight  [Intake] [Settings]` across the top of the window. Their note:
"Remove sessions for now. We're going to add a new top-level navigation between Intake and Settings called 'Work' which
will maybe contain sessions and such there, we'll see."

## Decided
1. **reference.** Remove every mention from tracked files: code, comments, tests, docs, the design doc and the README. A case-insensitive grep over tracked files must return nothing. The design doc's sections keep their content, described on their own terms ("Sessions sidebar and status", not "(from reference)"). Drop the decision-log bullets that exist only to talk about reference. Do not rewrite git history.
2. **Intake.** Rename every user-facing "Inbox" to "Intake": the tab, page header, empty states, aria labels, notifications, docs, README and design doc.
   - Also rename code identifiers, so the code and the UI share one word: `features/inbox` → `features/intake`, `InboxService` → `IntakeService`, `InboxApi`, the `IPC.inbox` channels, `InboxSnapshot`, `InboxEntry`, `InboxItem`, `INBOX_GROUP_IDS`, and so on. Use `git mv` so history follows.
   - Keep anything persisted readable: SQLite table names stay as they are. Settings keys such as `collapsedGroups` and `focus` keep their stored values, so an existing owner's data still loads. Check it with a unit test that loads a pre-rename settings blob.
3. **Shell.**
   - Remove the left sidebar entirely, including the Sessions list and Past sessions, for now.
   - Add a top bar: the app glyph logo and "Sagelight" on the left, then tabs **Intake** and **Settings**. Leave room for a future "Work" tab between them, but do not add it.
   - Cmd/Ctrl+1 opens Intake and Cmd/Ctrl+2 opens Settings. The bottom Terminal panel stays.
   - Remove the Agents and Preferences views from the renderer: their feature folders, views, routes, shortcuts, screenshots and e2e specs. Remove renderer-only code that nothing else uses. Keep main-process services that other features still use (the agent catalog feeds the scouts and the prioritizer; priority feedback still feeds ranking).
   - Remove now-unused IPC/preload surface only when nothing calls it, and update the smoke spec's area list to match.
4. **Agents in code.** The owner will edit agents in the repo (`resources/agents/*.md`) for now, so those files must be what runs.
   - Today `<userData>/agents` copies override the bundled ones and are never refreshed. Make the catalog read the bundled folder only.
   - Drop the seeding and the override, and the `agentsDir` setting and its UI. Older settings files that still carry `agentsDir` must still load.
   - Hand-off agent profiles that read the catalog keep working.
   - Leave the owner's existing `<userData>/agents` folder alone on disk; just stop reading it.
   - Update the design doc.
5. Re-shoot every screenshot (`node src/renderer/dev/screenshots.mjs`, all shots) and look at Intake and Settings in each of the four themes. Remove screenshots for deleted views.

## Bar
- Gates in common.md (base `main`; there is no feat/v1). e2e must cover:
  - the top tabs, by click and by Cmd/Ctrl+digit
  - Intake as the landing view
  - no sidebar
  - themes still applying
  - the existing Intake, focus, merge, terminals and settings flows
- No live Claude runs needed: spend $0.
