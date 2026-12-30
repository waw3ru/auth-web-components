# Better Auth White-Label Platform

A production-ready, white-labeled authentication monorepo built on
[Better Auth](https://www.better-auth.com) **v1.7.32**.

- **Framework-agnostic Web Components** (Lit) — drop `<auth-sign-in>` into any
  page; copy, logo, colors, tabs and enabled methods are all fetched from
  `GET /api/config/branding`.
- **PostgreSQL or SQLite** — one `DB_PROVIDER` switch, no code changes.
- **Polyglot protected APIs** — Node/Bun, Python (FastAPI + Flask) and Go
  (Fiber + Echo) all expose the same `GET /api/me` contract and trust the same
  auth server.
- **Headless Playwright E2E suite** — 56 tests covering branding, every
  sign-in method, MFA, and all five backends, on both databases.

## Repository layout

```
apps/auth-server/        Better Auth server (REST API, JWKS, branding, demo page)
packages/auth-ui/        White-labeled Web Components (ESM + UMD bundles)
examples/node-bun-app/   Node/Bun protected API + demo page        :3001
examples/python-fastapi/ FastAPI protected API + demo page         :4000
examples/python-flask/   Flask protected API + demo page           :4001
examples/go-fiber/       Go Fiber protected API + demo page        :5000
examples/go-echo/        Go Echo protected API + demo page         :5001
tests/e2e/               Playwright suite (specs/, helpers.ts)
docs/VERIFICATION.md     Step-by-step verification guide
```

Ports: auth server **3000**, examples **3001 / 4000 / 4001 / 5000 / 5001**.

## Quick start

```bash
npm install                     # approve install scripts for better-sqlite3 + esbuild
cp .env.example .env            # defaults to DB_PROVIDER=sqlite
npm run build:ui                # produces packages/auth-ui/dist/auth-ui.js
npm run build:demos             # recompiles every demo.css from the shared SCSS
npm run typecheck               # tsc across every workspace
npm run test:e2e                # Playwright, headless — boots everything it needs
```

`npm run test:e2e` starts the auth server, the Node/Bun app, both Python
services and both Go services itself; already-running instances are reused.

## Manual run

```bash
npm run dev:sqlite              # auth server on http://localhost:3000
# or
npm run dev:postgres            # same server, PostgreSQL

npm run start:node-app          # http://localhost:3001
uv --directory examples/python-fastapi run uvicorn main:app --port 4000
uv --directory examples/python-flask   run python main.py            # :4001
(cd examples/go-fiber && APP_PORT=5000 go run .)
(cd examples/go-echo  && APP_PORT=5001 go run .)
```

Open <http://localhost:3000/demo> for the auth server's own playground, or any
example's root URL for a protected page driven by the same components.

## Design system (Material Design 3)

All pages and Web Components are **mobile-first**, follow Material 3
(tokens, colour roles, shape/elevation/motion scales) and ship **light and
dark** schemes: the scheme follows `prefers-color-scheme` by default and a
sun/moon toggle (persisted in `localStorage`) pins it — the page then mirrors
the choice onto the components via their `theme` attribute.

- **SCSS, not CSS, is authored**: component styles live in
  `packages/auth-ui/src/styles/*.scss` and are compiled into the bundle by
  Vite; demo-page styles live in `examples/_shared/demo.scss` and are
  compiled to each `static/demo.css` by `npm run build:demos`
  (`scripts/build-demos.mjs`).
- **CSS and JS are separate files** — no inline `<style>`/`<script>` in the
  HTML. Behaviour lives in `demo.js` (plus `sw-register.js`).
- **Lucide icons** replace text that would not fit: sign-in tabs and nav
  chips collapse to icon-only on narrow widths (tab labels are driven by a
  container query on the card, so they appear only when the card is wide
  enough), with `aria-label`s keeping them accessible.
- **Animation** uses the M3 emphasized easing curves (card entrance, banner
  slide-in, tab pop, OTP shake/accept, theme-icon swap) and honours
  `prefers-reduced-motion`.
- **Service worker** (`packages/auth-ui/public/sw.js`, served as `/sw.js`
  by every server): network-first navigations and bundle assets with cache
  fallback, stale-while-revalidate branding, cache-first images — and
  auth-sensitive traffic (`/api/auth/*`, `/api/me`, session fragments) is
  never cached.
- **Go examples are htmx-driven**: `#state` swaps `GET /session-state` on
  load and on `auth-success`, the call buttons swap `GET /me-fragment`, and
  sign-out `POST`s `/auth/sign-out` (see `examples/_shared/app-htmx.js`).

## Web Components

```html
<script type="module" src="/auth-ui.js"></script>

<auth-sign-in
  base-url="http://localhost:3000"
  redirect-to="/"
  forgot-password-url="http://localhost:3000/demo?view=forgot"
></auth-sign-in>
```

Components: `<auth-sign-in>` (tabs: password, magic link, email OTP, phone
OTP, Google), `<auth-otp-verify>`, `<auth-forgot-password>`,
`<auth-reset-password>`.

Listen for the single `auth-success` event — the host never has to know which
flow just finished:

```js
document.addEventListener("auth-success", () => refreshSession());
```

ESM: `/auth-ui.js` (global-free, tree-shakeable).
UMD: `/auth-ui.umd.cjs` (registers on `window.AuthUI`, no bundler required).

## Protected API contract

Every example answers identically, so clients move between languages freely:

| Route                   | Auth                                   |
| ----------------------- | -------------------------------------- |
| `GET /health`           | public                                 |
| `GET /api/me`           | `Authorization: Bearer <jwt>` **or** `better-auth.session_token` cookie |
| `GET /`                 | demo page                              |
| `GET /auth-ui.js`       | Web Component bundle                   |
| anything else           | `404 {"error":"not_found"}`            |

```json
{
  "id": "…",
  "email": "user@example.com",
  "phone": null,
  "roles": [],
  "name": "Ada Lovelace",
  "emailVerified": true,
  "verifiedVia": "jwt"
}
```

`verifiedVia` is `"jwt"` (verified locally against
`http://localhost:3000/.well-known/jwks.json`, zero round trips per request) or
`"session"` (cookie introspected against `GET /api/auth/get-session`).

## Verification

See **[docs/VERIFICATION.md](docs/VERIFICATION.md)** for the full
step-by-step guide, including expected output for every command.

## Caveat: Better Auth `revokeUnprovenAccountAccess`

Better Auth 1.7.x hard-codes revocation of credentials for accounts whose
email is still unverified: a magic-link or email-OTP sign-in against an
`emailVerified: false` user **deletes every account row and session** that user
has. This repository opts out of the failure mode by always sending an email
verification link (`emailVerification.sendOnSignUp/sendOnSignIn = true`) so a
real mailbox proves control before any second method is used. The E2E suite
mirrors that with the `verifyEmail()` helper — read it before adding a test
that mixes password login with magic link or email OTP.
