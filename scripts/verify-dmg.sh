#!/usr/bin/env bash
# Checks the release DMG as a user gets it: mounts it (no Finder window), verifies the app's signature, and runs the
# app's self-test in the background against a throwaway profile. Prints the DMG's path and SHA-256 on success.
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(node -p "require('./package.json').version")
dmg="dist/Sagelight-IDE-${version}-arm64.dmg"
[ -f "$dmg" ] || { echo "verify-dmg: $dmg not found" >&2; exit 1; }

work=$(mktemp -d)
mount="$work/mnt"
trap 'hdiutil detach -quiet -force "$mount" 2>/dev/null || true; rm -rf "$work"' EXIT

hdiutil attach -quiet -nobrowse -noautoopen -readonly -mountpoint "$mount" "$dmg"
app="$mount/Sagelight IDE.app"

codesign --verify --deep --strict "$app"

# Without its execute bit, every Workspace terminal fails with "posix_spawnp failed"; the self-test opens none.
helper="$app/Contents/Resources/app.asar.unpacked/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper"
[ -x "$helper" ] || { echo "verify-dmg: node-pty's spawn-helper is not executable, so Workspace terminals can't start" >&2; exit 1; }

if ! SAGELIGHT_SELFTEST=1 SAGELIGHT_BACKGROUND=1 SAGELIGHT_USER_DATA="$work/profile" \
  SAGELIGHT_SELFTEST_LOG="$work/selftest.log" "$app/Contents/MacOS/Sagelight IDE" >"$work/app.log" 2>&1; then
  cat "$work/selftest.log" "$work/app.log" 2>/dev/null >&2 || true
  echo "verify-dmg: self-test failed" >&2
  exit 1
fi

echo "verify-dmg: signature valid, spawn-helper executable, self-test passed"
shasum -a 256 "$dmg"
