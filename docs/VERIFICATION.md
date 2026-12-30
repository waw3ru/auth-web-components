# Verification Guide

Every command below was run from the repository root. Each section lists the
command, what it proves, and the expected output.

---

## 0. Prerequisites

| Tool     | Verified version | Needed for                       |
| -------- | ---------------- | -------------------------------- |
| Node.js  | v26.15.1         | auth server, UI, Playwright      |
| npm      | 11.21.3          | workspaces                       |
| Python   | 3.14.4           | FastAPI / Flask examples         |
| `uv`     | 0.13.9           | Python dependency management     |
| Go       | 1.27.5           | Fiber / Echo examples            |
| Postgres | 16.16 (optional) | `DB_PROVIDER=postgres` runs      |

```bash
node -v && npm -v && uv --version && go version && pg_isready
```

---

## 1. Install and build

```bash
npm install
```

> npm asks for approval before running `better-sqlite3`'s and `esbuild`'s
> install scripts. Approve both — `better-sqlite3` compiles the native SQLite
> driver, `esbuild` downloads its binary.

```bash
cp .env.example .env          # DB_PROVIDER=sqlite by default
npm run build:ui
```

**Expected** — `packages/auth-ui/dist/`:

```
auth-ui.js          ~82 kB   (gzip ~20 kB)
auth-ui.umd.cjs     ~66 kB   (global `AuthUI`)
```

```bash
npm run typecheck
```

**Expected**: exit `0`, four workspaces checked —
`@auth/server`, `@auth/ui`, `@example/node-bun-app`, `@tests/e2e`, no output.

---

## 2. Full E2E suite (SQLite)

```bash
npm run test:e2e
```

Playwright boots everything it needs (reusing anything already listening):

| Server               | Port | Command                                        |
| -------------------- | ---- | ---------------------------------------------- |
| auth server          | 3000 | `npm run start -w @auth/server`                |
| node-bun-app         | 3001 | `npm run start -w @example/node-bun-app`       |
| python-fastapi       | 4000 | `uv run uvicorn main:app --port 4000`          |
| python-flask         | 4001 | `uv run python main.py`                        |
| go-fiber             | 5000 | `go run .`                                     |
| go-echo              | 5001 | `go run .`                                     |

**Expected**:

```
  56 passed (41.4s)
```

Breakdown:

| Spec                          | Tests | Covers                                        |
| ----------------------------- | ----- | --------------------------------------------- |
| `white-label.spec.ts`         | 7     | branding endpoint, copy/logo/tokens, tabs, all four components, attribute overrides, UMD registration |
| `email-password.spec.ts`      | 4     | sign-up, sign-in, `/api/me` (cookie + JWT), sign-out, wrong password, confirm mismatch, password masking |
| `forgot-reset.spec.ts`        | 5     | reset request, emailed link, reset, replay rejection |
| `magic-link.spec.ts`          | 7     | request, verify, single-use token, unknown-address provisioning |
| `otp.spec.ts`                 | 7     | email OTP (existing + new address, wrong code, resend countdown), standalone component, phone OTP |
| `mfa.spec.ts`                 | 6     | TOTP enable (password required), challenge on sign-in, wrong code, recovery, refusal without password |
| `polyglot.spec.ts`            | 20    | 5 backends × health / 401 / bad-JWT / bearer-JWT / session-cookie / demo page / bundle / JSON 404, plus a browser sign-in against FastAPI |

HTML report:

```bash
npx playwright show-report tests/e2e/playwright-report
```

---

## 3. Full E2E suite (PostgreSQL)

```bash
psql "postgresql://postgres:<password>@localhost:5432/postgres" \
  -c "CREATE DATABASE better_auth_db"        # once; `make db-create-postgres` also does this
```

**Critical**: servers keep the database they were started with. Stop anything
already listening before switching providers, otherwise Playwright reuses a
stale process and you get spurious `401`s.

```bash
for p in 3000 3001 4000 4001 5000 5001; do
  pid=$(ss -lptn "sport = :$p" | grep -oP 'pid=\K[0-9]+' | head -1)
  [ -n "$pid" ] && kill "$pid"
done
sleep 3

DB_PROVIDER=postgres npm run test:e2e
```

**Expected**:

```
  56 passed (41.6s)
```

Migrations run automatically on boot (`AUTO_MIGRATE=true`).

---

## 4. Smoke test (REST-only, no browser)

Exercises every auth flow against a running server without Playwright:

```bash
npm run dev:sqlite &                 # or leave an existing server running
node apps/auth-server/scripts/smoke.mjs
```

**Expected** (abbreviated — 8 sections, all green):

```
4) magic link
  ok  magic-link request 200
  ok  magic link stored
  ok  magic-link verify 302
  ok  session after magic link
5) email OTP
  ok  send email otp 200
  ok  sign-in with email otp 200
6) phone OTP
  ok  send phone otp 200
  ok  phone verify 200
7) MFA (TOTP)
  ok  enable totp 200
  ok  sign-in demands 2FA challenge
  ok  2fa challenge solved 200
8) sign-out
  ok  sign-out 200
  ok  session cleared after sign-out

ALL SMOKE CHECKS PASSED
```

---

## 5. Manual spot-checks

Start the stack:

```bash
npm run build:ui
npm run dev:sqlite &                       # :3000
npm run start:node-app &                   # :3001
uv --directory examples/python-fastapi run uvicorn main:app --port 4000 &
uv --directory examples/python-flask   run python main.py &
(cd examples/go-fiber && APP_PORT=5000 go run .) &
(cd examples/go-echo  && APP_PORT=5001 go run .) &
```

### 5.1 Auth server

```bash
curl -s http://localhost:3000/health
curl -s http://localhost:3000/api/config/branding | head -c 400
```

**Expected**: `{"status":"ok",...}` and a JSON document with `baseURL`,
`appName`, `tabs`, `primaryColor`, `heading`, `footerCopy`, …

### 5.2 Protected `/api/me` on every backend

```bash
EMAIL="verify-$(date +%s)@example.com"
curl -s -c /tmp/v.txt -X POST http://localhost:3000/api/auth/sign-up/email \
  -H 'Content-Type: application/json' -H 'Origin: http://localhost:3000' \
  -d "{\"name\":\"V\",\"email\":\"$EMAIL\",\"password\":\"password1234\"}" >/dev/null

for port in 3001 4000 4001 5000 5001; do
  echo "-- :$port anonymous --"; curl -s -o /dev/null -w '%{http_code}\n' http://localhost:$port/api/me
  echo "-- :$port cookie --";    curl -s -b /tmp/v.txt http://localhost:$port/api/me; echo
  T=$(curl -s -b /tmp/v.txt -H 'Origin: http://localhost:3000' \
        http://localhost:3000/api/auth/token \
        | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])")
  echo "-- :$port jwt --";       curl -s -H "Authorization: Bearer $T" http://localhost:$port/api/me; echo
done
```

**Expected** for each of the five ports:

- anonymous → `401`
- cookie → `200` with `"verifiedVia": "session"`
- bearer JWT → `200` with `"verifiedVia": "jwt"`
- identical `id` / `email` / `name` across all five (one auth server, five
  languages)

### 5.3 Static assets and 404s

```bash
for port in 3001 4000 4001 5000 5001; do
  printf "%s  page=%s bundle=%s 404=%s\n" ":$port" \
    "$(curl -s -o /dev/null -w '%{http_code}' http://localhost:$port/)" \
    "$(curl -s -o /dev/null -w '%{http_code}' http://localhost:$port/auth-ui.js)" \
    "$(curl -s http://localhost:$port/nope)"
done
```

**Expected**: `page=200 bundle=200` and
`{"error":"not_found","message":"/nope"}` for every port.

### 5.4 Browser

Open <http://localhost:3000/demo> — the auth server's playground with
session card and `?view=` switching — or any example root (e.g.
<http://localhost:4000/>) for the same widget mounted in a foreign framework.

---

## 6. What "verified" means

| Claim                                              | Proven by                              |
| -------------------------------------------------- | -------------------------------------- |
| White-label branding drives the UI                 | `white-label.spec.ts` (7 tests)        |
| Password / magic link / email OTP / phone OTP      | `email-password`, `magic-link`, `otp`  |
| MFA (TOTP + challenge + recovery)                  | `mfa.spec.ts`                          |
| Password reset end-to-end                          | `forgot-reset.spec.ts`                 |
| Session cookie **and** bearer JWT accepted         | `email-password`, `polyglot`           |
| Five interchangeable backends                      | `polyglot.spec.ts` (20 tests)          |
| SQLite **and** PostgreSQL                          | steps 2 and 3 above, both `56 passed`  |
| ESM **and** UMD bundles register                  | `white-label.spec.ts`                  |
| REST-only flows without a browser                  | `scripts/smoke.mjs`                    |

---

## 7. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `401` on `/api/me` after switching `DB_PROVIDER` | A server from the previous provider is still listening. Kill ports 3000/3001 and re-run. |
| `npm install` fails on `better-sqlite3` | Approve the install script, or `npm install-scripts approve better-sqlite3 esbuild`. |
| Playwright cannot bind a port | Something else holds it: `ss -lptn 'sport = :3000'`, then `kill <pid>`. Never `pkill -f` on a pattern that matches your own shell. |
| Python examples fail to import | Run them through `uv` from their own directory: `uv --directory examples/python-fastapi run uvicorn main:app --port 4000`. |
| `go: module lookup disabled by GOPROXY=off` | Set `GOPROXY=proxy.golang.org` (already the default here). |
| Web Components show default copy, not branded | The page fetched branding before the server was up. Reload; `waitForBranding()` in tests guards against this. |
| Magic-link/OTP test wipes a password account | Better Auth's `revokeUnprovenAccountAccess` — see the caveat in the root `README.md`. Verify the email first (`verifyEmail()` helper). |
