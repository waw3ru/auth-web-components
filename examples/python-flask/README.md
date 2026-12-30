# Flask example

A protected `GET /api/me` endpoint plus a demo page that mounts the
white-labeled `<auth-sign-in>` Web Component.

## Run

```bash
# from the repo root (the bundle must exist first)
npm run build:ui

uv --directory examples/python-flask run python main.py
```

Then open <http://localhost:4001/>.

| Route            | Auth                              |
| ---------------- | --------------------------------- |
| `GET /health`    | public                            |
| `GET /api/me`    | bearer JWT **or** session cookie  |
| `GET /`          | demo page                         |
| `GET /auth-ui.js`| the built Web Component bundle    |

## How authentication works

Identical to the FastAPI example — only the framework differs:

1. **Bearer JWT (preferred).** EdDSA public keys are fetched from
   `http://localhost:3000/.well-known/jwks.json`, cached for five minutes
   behind a lock (Flask serves several threads), and used to verify
   `Authorization: Bearer <jwt>` locally. `iss` / `aud` come from
   `GET /api/config/branding`.
2. **Session cookie (fallback).** The `better-auth.session_token` cookie is
   introspected against `GET /api/auth/get-session`.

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
  "verifiedVia": "session"
}
```
