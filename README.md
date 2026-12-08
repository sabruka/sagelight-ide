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

## Start: open Claude on an item

Start opens Claude Code in your own terminal app. Pick it in **Settings → Start**: a new tab in **iTerm**, or a new
Space in **Herdr** (the app, driven through `herdr-app`, which must be open). The app manages the session and its status
from then on; Sagelight tracks nothing after the launch. The app comes to the front on the new tab or Space.

1. In Intake, select a Jira ticket or a Slack message and press **Start** (or Enter).
2. Sagelight asks Claude which repo fits the item, from the git repos one level down in **Repo folders** (default
   `~/git`, `~/src`, `~/git_personal`). Folders you picked before (**Saved folders**) are hints, and the fallback when
   Claude can't run.
3. The row asks **Open Claude in ~/git/web?** **Yes** opens it. **Select Path** picks another folder, saves it for the
   ticket's project, and opens Claude there. **No** drops it.
4. A Jira ticket runs the **Pick-up skill** with the key: `claude "/personal_scripts:pick-up-ticket PLAT-482"` by
   default. A Slack message runs a prompt Claude writes from the message; when Claude can't, the message goes to Claude
   in a brief file instead.

**Hand off → Investigate it** on a Jira ticket opens a read-only Claude session the same way. Sessions Sagelight opens
cannot commit, push, or comment on, merge or close PRs.

On macOS, the first iTerm launch asks you to let Sagelight control iTerm.

## Version History

// Add things here as we release new versions.
