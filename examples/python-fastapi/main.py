"""
FastAPI example backend for the white-labeled auth platform.

Routes
------
GET /health     public liveness probe
GET /api/me     protected — bearer JWT (verified locally against the auth
                server's JWKS) or the Better Auth session cookie; 401 otherwise
GET /auth-ui.js the built Web Component bundle (copied from packages/auth-ui)
GET /           demo page mounting <auth-sign-in> with base-url pointing at
                the auth server

Why the JWT path first?
    The auth server publishes EdDSA public keys at
    /.well-known/jwks.json precisely so stateless backends can verify tokens
    without a network hop per request. The cookie path is the convenience
    fallback for browsers, which already hold the session cookie.
"""
from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Any

import httpx
import jwt
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response

# --------------------------------------------------------------------- *
# Configuration
# --------------------------------------------------------------------- *

AUTH_URL = os.getenv("BETTER_AUTH_URL", "http://localhost:3000").rstrip("/")
APP_PORT = int(os.getenv("APP_PORT", "4000"))
APP_NAME = os.getenv("APP_NAME", "FastAPI example")
SESSION_COOKIE = "better-auth.session_token"

REPO_ROOT = Path(__file__).resolve().parents[2]
UI_BUNDLE = REPO_ROOT / "packages" / "auth-ui" / "dist" / "auth-ui.js"
DEMO_HTML = Path(__file__).with_name("static") / "index.html"
STATIC_DIR = Path(__file__).with_name("static")
SW_JS = REPO_ROOT / "packages" / "auth-ui" / "dist" / "sw.js"
SW_REGISTER_JS = REPO_ROOT / "packages" / "auth-ui" / "dist" / "sw-register.js"


def _static_response(path: Path, media_type: str) -> Response:
    """Serves a demo asset (CSS compiled from SCSS, JS, service worker)."""
    if not path.exists():
        return JSONResponse(status_code=404, content={"error": "not_found", "message": str(path)})
    return Response(content=path.read_text(encoding="utf-8"), media_type=media_type,
                    headers={"Cache-Control": "no-cache"})

# Origins allowed to call this example's API from a browser.
CORS_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in os.getenv(
        "CORS_ORIGINS",
        "http://localhost:3000,http://localhost:4000,http://localhost:4001",
    ).split(",")
    if origin.strip()
]


def _public_settings() -> dict[str, Any]:
    """Reads the public branding document (issuer + audience for the JWT)."""
    try:
        response = httpx.get(f"{AUTH_URL}/api/config/branding", timeout=5.0)
        response.raise_for_status()
        return response.json()
    except Exception as exc:  # pragma: no cover - only when auth server is down
        print(f"[fastapi] branding unavailable ({exc}); falling back to defaults")
        return {}


BRANDING = _public_settings()
# `iss` and `aud` must match what the auth server stamps onto every token.
JWT_ISSUER = BRANDING.get("baseURL", AUTH_URL)
JWT_AUDIENCE = BRANDING.get("appName", "Acme ID")

# --------------------------------------------------------------------- *
# JWKS cache — refreshed lazily, never blocking the event loop
# --------------------------------------------------------------------- *

JWKS_URL = f"{AUTH_URL}/.well-known/jwks.json"
JWKS_TTL_SECONDS = 300

_jwks: dict[str, Any] | None = None
_jwks_fetched_at = 0.0
_client: httpx.AsyncClient | None = None


def client() -> httpx.AsyncClient:
    """One shared async HTTP client for session introspection."""
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(timeout=5.0)
    return _client


async def jwks(force_refresh: bool = False) -> dict[str, Any]:
    """Returns the cached JWKS, re-fetching it when stale or forced."""
    global _jwks, _jwks_fetched_at
    if _jwks is None or force_refresh or time.monotonic() - _jwks_fetched_at > JWKS_TTL_SECONDS:
        response = await client().get(JWKS_URL)
        response.raise_for_status()
        _jwks = response.json()
        _jwks_fetched_at = time.monotonic()
    return _jwks


async def verify_bearer(token: str) -> dict[str, Any] | None:
    """Verifies an EdDSA JWT locally. Returns the payload or `None`."""
    try:
        header = jwt.get_unverified_header(token)
        kid = header.get("kid")
        document = await jwks()
        jwk = next((key for key in document.get("keys", []) if key.get("kid") == kid), None)
        if jwk is None:
            # New signing key — force one refresh before giving up.
            document = await jwks(force_refresh=True)
            jwk = next(
                (key for key in document.get("keys", []) if key.get("kid") == kid), None
            )
        if jwk is None:
            return None
        public_key = jwt.PyJWK.from_dict(jwk).key
        return jwt.decode(
            token,
            public_key,
            algorithms=["EdDSA"],
            issuer=JWT_ISSUER,
            audience=JWT_AUDIENCE,
        )
    except Exception:
        return None


async def session_user(request: Request) -> dict[str, Any] | None:
    """Introspects the Better Auth session cookie against the auth server."""
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    try:
        response = await client().get(
            f"{AUTH_URL}/api/auth/get-session",
            headers={"Cookie": f"{SESSION_COOKIE}={token}", "Origin": AUTH_URL},
        )
        if response.status_code != 200:
            return None
        body = response.json()
        return body.get("user") or None
    except Exception:
        return None


def public_user(user: dict[str, Any], verified_via: str) -> dict[str, Any]:
    """Normalises the user shape every example in this repo returns."""
    return {
        "id": user.get("id"),
        "email": user.get("email"),
        "phone": user.get("phoneNumber"),
        # Roles come from the admin plugin / additional user fields when they
        # are enabled; the base Better Auth schema has no role column.
        "roles": list(user.get("roles") or []),
        "name": user.get("name"),
        "emailVerified": bool(user.get("emailVerified")),
        "verifiedVia": verified_via,
    }


# --------------------------------------------------------------------- *
# Application
# --------------------------------------------------------------------- *

app = FastAPI(title=APP_NAME, docs_url=None, redoc_url=None, openapi_url=None)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
    expose_headers=["Authorization", "Content-Type"],
)


@app.exception_handler(404)
async def not_found(request: Request, exc: Exception) -> JSONResponse:
    """Uniform JSON 404 so every example answers with the same contract."""
    return JSONResponse(
        status_code=404,
        content={"error": "not_found", "message": request.url.path},
    )


@app.get("/health")
async def health() -> dict[str, Any]:
    return {"status": "ok", "app": APP_NAME, "framework": "fastapi"}


@app.get("/api/me")
async def me(request: Request) -> Response:
    authorization = request.headers.get("authorization", "")
    user: dict[str, Any] | None = None
    verified_via = ""

    if authorization.lower().startswith("bearer "):
        user = await verify_bearer(authorization[7:].strip())
        verified_via = "jwt"
    if user is None:
        user = await session_user(request)
        verified_via = "session"
    if user is None:
        return JSONResponse(
            status_code=401,
            content={"error": "unauthorized", "message": "Missing or invalid credentials"},
        )
    return JSONResponse(public_user(user, verified_via))


@app.get("/auth-ui.js")
async def ui_bundle() -> Response:
    if not UI_BUNDLE.exists():
        return JSONResponse(
            status_code=404,
            content={
                "error": "not_found",
                "message": f"Web Component bundle missing — run `npm run build:ui` first ({UI_BUNDLE}).",
            },
        )
    return Response(
        content=UI_BUNDLE.read_text(encoding="utf-8"),
        media_type="text/javascript; charset=utf-8",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/demo.css")
async def demo_css() -> Response:
    return _static_response(STATIC_DIR / "demo.css", "text/css; charset=utf-8")


@app.get("/demo.js")
async def demo_js() -> Response:
    return _static_response(STATIC_DIR / "demo.js", "text/javascript; charset=utf-8")


@app.get("/sw.js")
async def sw_js() -> Response:
    return _static_response(SW_JS, "text/javascript; charset=utf-8")


@app.get("/sw-register.js")
async def sw_register_js() -> Response:
    return _static_response(SW_REGISTER_JS, "text/javascript; charset=utf-8")


@app.get("/")
async def index() -> Response:
    if not DEMO_HTML.exists():
        return JSONResponse(status_code=404, content={"error": "not_found"})
    return Response(
        content=DEMO_HTML.read_text(encoding="utf-8"),
        media_type="text/html; charset=utf-8",
    )


@app.on_event("shutdown")
async def _close_client() -> None:
    if _client is not None and not _client.is_closed:
        await _client.aclose()


def main() -> None:  # pragma: no cover
    import uvicorn

    uvicorn.run("main:app", host="127.0.0.1", port=APP_PORT, log_level="info")


if __name__ == "__main__":
    main()
