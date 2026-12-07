# sagelight-ide
AI-Assisted custom IDE.

## INTENT.md

If you are reading this, then you are the bot in charge of building this system.

Your job is to help me dispatch and prioritize work. In order to do so, you're going to need to have access to the following:

- Claude Code
- Github
- JIRA
- Slack

This system is going to use MCPs to identify the highest priority items, both long-term and short-term, which I need to handle. This system will be built like an IDE, and will feature a terminal window system which will allow me to launch applications and claude sessions. I will want advice on the infrastructure of this in order to be built and deployed anywhere.

The general workflow of this application will be the following:

1. Open the application.
2. Refresh.
3. Intake contains a list of prioritized items to address. Windows will show whether they are work items or slack messages or things of that nature.
4. I am able to prioritize up or down certain tickets with certain reasons. This will be used by the underlying prioritizing agent in order to decide which is more or less priority to handle.

There will be a folder, ./AGENTS.md, which allows me to create sub-agents and customize them as best as possible.

## Installation Instructions

Needs [nvm](https://github.com/nvm-sh/nvm) (the repo pins Node 24 in `.nvmrc`), [Claude Code](https://claude.com/claude-code) signed in, and the GitHub CLI (`gh`) signed in.

```
make run
```

`make run` installs dependencies on first use, then starts Sagelight in development mode.

## Terminal window

**Hidden for now.** Start, Hand off and the terminal window stay out of sight until a Work tab gives them a home. To
switch them back on, quit Sagelight, set `"sessionsEnabled": true` inside `settings` in
`~/Library/Application Support/Sagelight/settings.json`, and start it again.

Shells and Claude sessions run in a separate **Sagelight Terminal** window, not in the main window.

1. In Intake, select a Jira ticket and press **Start** (or Enter). Sagelight opens the terminal window and runs
   `claude "/personal_scripts:pick-up-ticket <KEY>"` in a new tab named for the ticket, in the repo the workspace map
   (Settings) gives for its project. The skill comes from your Claude Code commands
   (`~/.claude/commands/personal_scripts/pick-up-ticket.md`).
2. **Hand off → Investigate it** on a Jira ticket starts a read-only Claude session in the same window.
3. Close the window to hide it. Sessions keep running, and **Terminal · N** in the top bar brings it back. A tab's ×
   ends its session; quitting Sagelight ends them all.

Only Jira tickets offer Start and Hand off. Sessions Sagelight starts cannot commit, push, or comment on, merge or close
PRs.

## Version History

// Add things here as we release new versions.
