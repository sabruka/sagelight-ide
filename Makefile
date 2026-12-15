SHELL := /bin/bash
NVM := source "$${NVM_DIR:-$$HOME/.nvm}/nvm.sh" >/dev/null && nvm use >/dev/null

.PHONY: run dist

## run: start Sagelight in development mode (installs dependencies on first run)
run:
	@$(NVM) && { [ -d node_modules ] || npm ci; } && npm run dev

## dist: build the Apple Silicon DMG for a GitHub release from a clean checkout, then self-test it
dist:
	@[ "$$(uname -sm)" = "Darwin arm64" ] || { echo "make dist runs on an Apple Silicon Mac."; exit 1; }
	@[ -z "$$(git status --porcelain)" ] || { echo "Commit or stash your changes first: the DMG must match a commit."; exit 1; }
	@$(NVM) && npm ci && npm run typecheck && npm run lint && npm test
	@rm -rf dist && $(NVM) && npm run package -- --mac --arm64
	@bash scripts/verify-dmg.sh
