# Fiber example

A protected `GET /api/me` endpoint plus a demo page that mounts the
white-labeled `<auth-sign-in>` Web Component — same contract as every other
example in this repo, implemented with [Fiber](https://gofiber.io) v3.

## Run

```bash
# from the repo root (the bundle must exist first)
npm run build:ui

APP_PORT=5000 go run .
```

Then open <http://localhost:5000/>.

| Route            | Auth                              |
| ---------------- | --------------------------------- |
| `GET /health`    | public                            |
| `GET /api/me`    | bearer JWT **or** session cookie  |
| `GET /`          | demo page                         |
| `GET /auth-ui.js`| the built Web Component bundle    |
| anything else    | `404 {"error":"not_found"}`       |

## How authentication works

1. **Bearer JWT (preferred).** EdDSA public keys are fetched from
   `http://localhost:3000/.well-known/jwks.json`, cached for five minutes
   behind a mutex, and used to verify `Authorization: Bearer <jwt>` in
   process — zero round trips per request. `kid` is matched against the JWKS;
   an unknown `kid` forces one refresh to tolerate key rotation. `iss` and
   `aud` come from `GET /api/config/branding`, so renaming the tenant needs no
   code change.
2. **Session cookie (fallback).** The `better-auth.session_token` cookie is
   introspected against `GET /api/auth/get-session`. This is what the browser
   demo uses.

Anything else returns `401 {"error": "unauthorized"}`.

## Response shape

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

`verifiedVia` is `"jwt"` or `"session"`, telling you which mechanism
authenticated the call. The FastAPI, Flask, Echo and Bun examples return the
identical document.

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
