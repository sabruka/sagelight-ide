SHELL := /bin/bash
NVM := source "$${NVM_DIR:-$$HOME/.nvm}/nvm.sh" >/dev/null && nvm use >/dev/null

.PHONY: run

## run: start Sagelight in development mode (installs dependencies on first run)
run:
	@$(NVM) && { [ -d node_modules ] || npm ci; } && npm run dev
