# ============================================================================
# Better Auth White-Label Platform — one-command entry points
# Run `make help` to list every target.
# ============================================================================
SHELL := /bin/bash
.DEFAULT_GOAL := help

.PHONY: help install build build-ui build-server \
        db-postgres db-sqlite db-create-postgres \
        server server-sqlite server-postgres \
        demo test test-report clean

help: ## Show this help
	@grep -hE '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-20s\033[0m %s\n", $$1, $$2}'

install: ## Install all workspace dependencies
	npm install

build: build-ui build-server ## Build Web Components + auth server

build-ui: ## Build the white-labeled Web Component bundle (ESM + UMD)
	npm run build:ui

build-server: ## Type-check/build the auth server
	npm run build:server

db-create-postgres: ## Create the `better_auth_db` database if missing (needs local postgres superuser)
	npm run setup:db:postgres

db-sqlite: ## Run Better Auth migrations against SQLite
	npm run setup:db:sqlite

db-postgres: ## Run Better Auth migrations against PostgreSQL
	npm run setup:db:postgres

server: server-sqlite ## Alias for `make server-sqlite`

server-sqlite: ## Start the auth server backed by SQLite
	npm run dev:sqlite

server-postgres: ## Start the auth server backed by PostgreSQL
	npm run dev:postgres

demo: ## Start the Node/Bun demo app (serves the Web Component playground)
	npm run start:node-app

test: ## Run the Playwright headless E2E suite
	npm run test:e2e

test-report: ## Open the HTML report from the last E2E run
	npx playwright show-report tests/e2e/playwright-report

clean: ## Remove build output, reports and local SQLite data
	rm -rf packages/auth-ui/dist apps/auth-server/dist \
	       tests/e2e/playwright-report tests/e2e/test-results \
	       apps/auth-server/data data
