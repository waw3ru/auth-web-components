import { defineConfig, devices } from "@playwright/test";
import { fileURLToPath } from "node:url";
import path from "node:path";

/**
 * Playwright configuration — always headless.
 *
 * `webServer` boots the Better Auth server before the run and reuses an
 * already-running instance (useful during development). Choose the database
 * with `DB_PROVIDER`:
 *
 *   npm run test:e2e                        # SQLite (default)
 *   DB_PROVIDER=postgres npm run test:e2e   # PostgreSQL
 */
const DB_PROVIDER = process.env.DB_PROVIDER ?? "sqlite";
const AUTH_URL = process.env.AUTH_URL ?? "http://localhost:3000";
/** Monorepo root — Playwright defaults `webServer.cwd` to this file's folder. */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const APP_PORT = Number(process.env.APP_PORT ?? 3001);
const APP_URL = process.env.APP_URL ?? `http://localhost:${APP_PORT}`;

/** Origins every backend must accept — mirrors `.env` `CORS_ORIGINS`. */
const CORS_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:4000",
  "http://localhost:4001",
  "http://localhost:5000",
  "http://localhost:5001",
].join(",");

export default defineConfig({
  testDir: "./specs",
  outputDir: "./test-results",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]]
    : [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],

  use: {
    baseURL: AUTH_URL,
    headless: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    actionTimeout: 10_000,
    ...devices["Desktop Chrome"],
    // Chromium defaults; headless is forced above regardless of the device.
    launchOptions: { headless: true },
  },

  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], headless: true } }],

  webServer: [
    {
      command: "npm run start -w @auth/server",
      cwd: REPO_ROOT,
      url: `${AUTH_URL}/health`,
      reuseExistingServer: true,
      timeout: 90_000,
      env: {
        ...process.env,
        DB_PROVIDER,
        NODE_ENV: "test",
        AUTO_MIGRATE: "true",
        EXPOSE_DEV_TOKENS: "true",
        SERVE_UI: "true",
      },
    },
    {
      // Protected `/api/me` used by the email+password and polyglot specs.
      command: "npm run start -w @example/node-bun-app",
      cwd: REPO_ROOT,
      url: `${APP_URL}/health`,
      reuseExistingServer: true,
      timeout: 90_000,
      env: { ...process.env, DB_PROVIDER, APP_PORT: APP_PORT.toString() },
    },
    // ---- Section 5: polyglot examples ---------------------------------
    {
      command: "uv run uvicorn main:app --host 127.0.0.1 --port 4000",
      cwd: path.join(REPO_ROOT, "examples/python-fastapi"),
      url: "http://localhost:4000/health",
      reuseExistingServer: true,
      timeout: 120_000,
      env: { ...process.env, BETTER_AUTH_URL: AUTH_URL, CORS_ORIGINS },
    },
    {
      command: "uv run python main.py",
      cwd: path.join(REPO_ROOT, "examples/python-flask"),
      url: "http://localhost:4001/health",
      reuseExistingServer: true,
      timeout: 120_000,
      env: { ...process.env, BETTER_AUTH_URL: AUTH_URL, CORS_ORIGINS },
    },
    {
      command: "go run .",
      cwd: path.join(REPO_ROOT, "examples/go-fiber"),
      url: "http://localhost:5000/health",
      reuseExistingServer: true,
      timeout: 180_000,
      env: { ...process.env, BETTER_AUTH_URL: AUTH_URL, CORS_ORIGINS, APP_PORT: "5000" },
    },
    {
      command: "go run .",
      cwd: path.join(REPO_ROOT, "examples/go-echo"),
      url: "http://localhost:5001/health",
      reuseExistingServer: true,
      timeout: 180_000,
      env: { ...process.env, BETTER_AUTH_URL: AUTH_URL, CORS_ORIGINS, APP_PORT: "5001" },
    },
  ],
});
