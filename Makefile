SHELL := /bin/bash
NVM := source "$${NVM_DIR:-$$HOME/.nvm}/nvm.sh" >/dev/null && nvm use >/dev/null

.PHONY: run dist dist-mac dist-checks on-apple-silicon

## run: start Sagelight in development mode (installs dependencies on first run)
run:
	@$(NVM) && { [ -d node_modules ] || npm ci; } && npm run dev

## dist: build the release for every supported platform (macOS for now; add dist-win and the like beside dist-mac)
dist: dist-mac

## dist-mac: build the Apple Silicon DMG for a GitHub release from a clean checkout, then self-test it
dist-mac: on-apple-silicon dist-checks
	@rm -rf dist/mac-arm64 dist/*-arm64.dmg dist/*-arm64.dmg.blockmap
	@$(NVM) && npm run package -- --mac --arm64
	@bash scripts/verify-dmg.sh

# Every platform's release must match a commit that passes the checks.
dist-checks:
	@[ -z "$$(git status --porcelain)" ] || { echo "Commit or stash your changes first: the release must match a commit."; exit 1; }
	@$(NVM) && npm ci && npm run typecheck && npm run lint && npm test

on-apple-silicon:
	@[ "$$(uname -sm)" = "Darwin arm64" ] || { echo "make dist-mac runs on an Apple Silicon Mac."; exit 1; }
