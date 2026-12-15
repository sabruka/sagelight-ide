<!-- Paste this into the GitHub release. Replace <version> and fill in What's new. -->

## What's new

- …

## Install

Apple Silicon Macs only (M1 or later). Needs [Claude Code](https://claude.com/claude-code) and the
[GitHub CLI](https://cli.github.com), each logged in once from a terminal (`claude`, then `gh auth login`).

1. Download **Sagelight-IDE-<version>-arm64.dmg** below.
2. Open it and drag **Sagelight IDE** into **Applications**.
3. Open Sagelight. macOS says it "could not verify" the app, because Sagelight is not notarized by Apple. Click
   **Done**, then go to **System Settings → Privacy & Security**, click **Open Anyway** next to "Sagelight IDE was
   blocked", and confirm. Only the first launch asks.
   - Or, in a terminal: `xattr -dr com.apple.quarantine "/Applications/Sagelight IDE.app"`
4. Sagelight opens on a short setup. Skip anything you don't have yet; **Settings → Prerequisites → Run setup again**
   brings it back.

Updating: replace the app in Applications with the new one. Your settings are kept.
