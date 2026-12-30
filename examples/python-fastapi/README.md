# FastAPI example

A protected `GET /api/me` endpoint plus a demo page that mounts the
white-labeled `<auth-sign-in>` Web Component.

## Run

```bash
# from the repo root (the bundle must exist first)
npm run build:ui

uv --directory examples/python-fastapi run uvicorn main:app --host 127.0.0.1 --port 4000
```

Then open <http://localhost:4000/>.

| Route         | Auth                          |
| ------------- | ----------------------------- |
| `GET /health` | public                        |
| `GET /api/me` | bearer JWT **or** session cookie |
| `GET /`       | demo page                     |
| `GET /auth-ui.js` | the built Web Component bundle |

## How authentication works

1. **Bearer JWT (preferred).** The auth server publishes EdDSA public keys at
   `http://localhost:3000/.well-known/jwks.json`. This service fetches them,
   caches them for five minutes, and verifies `Authorization: Bearer <jwt>`
   locally — no network hop per request. `iss` and `aud` are taken from
   `GET /api/config/branding`, so a renamed tenant keeps working without
   code changes.
2. **Session cookie (fallback).** When no `Authorization` header is present,
   the `better-auth.session_token` cookie is introspected against
   `GET /api/auth/get-session`. This is what the browser demo uses.

Anything else returns `401 {"error": "unauthorized"}`.

## Response shape

Every example in this repository returns the same document, so a client can
move between Node, Python and Go without changes:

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

`verifiedVia` is `"jwt"` or `"session"` and tells you which mechanism
authenticated the call.
