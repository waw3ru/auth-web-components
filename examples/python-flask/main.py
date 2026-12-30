"""
Flask example backend for the white-labeled auth platform.

Routes
------
GET /health     public liveness probe
GET /api/me     protected — bearer JWT (verified locally against the auth
                server's JWKS) or the Better Auth session cookie; 401 otherwise
GET /auth-ui.js the built Web Component bundle (copied from packages/auth-ui)
GET /           demo page mounting <auth-sign-in> with base-url pointing at
                the auth server

Flask is synchronous, so both the JWKS cache and the session introspection
call use `requests` directly — the same logic as the FastAPI example, minus
the event loop.
"""
from __future__ import annotations

import os
import threading
import time
from pathlib import Path
from typing import Any

import jwt
import requests
from flask import Flask, Response, jsonify, request

# --------------------------------------------------------------------- *
# Configuration
# --------------------------------------------------------------------- *

AUTH_URL = os.getenv("BETTER_AUTH_URL", "http://localhost:3000").rstrip("/")
APP_PORT = int(os.getenv("APP_PORT", "4001"))
APP_NAME = os.getenv("APP_NAME", "Flask example")
SESSION_COOKIE = "better-auth.session_token"

REPO_ROOT = Path(__file__).resolve().parents[2]
UI_BUNDLE = REPO_ROOT / "packages" / "auth-ui" / "dist" / "auth-ui.js"
DEMO_HTML = Path(__file__).with_name("static") / "index.html"
STATIC_DIR = Path(__file__).with_name("static")
SW_JS = REPO_ROOT / "packages" / "auth-ui" / "dist" / "sw.js"
SW_REGISTER_JS = REPO_ROOT / "packages" / "auth-ui" / "dist" / "sw-register.js"


def _static_response(path: Path, mimetype: str):
    """Serves a demo asset (CSS compiled from SCSS, JS, service worker)."""
    if not path.exists():
        return {"error": "not_found", "message": str(path)}, 404
    return Response(path.read_text(encoding="utf-8"), mimetype=mimetype,
                    headers={"Cache-Control": "no-cache"})

CORS_ORIGINS = {
    origin.strip().rstrip("/")
    for origin in os.getenv(
        "CORS_ORIGINS",
        "http://localhost:3000,http://localhost:4000,http://localhost:4001",
    ).split(",")
    if origin.strip()
}


def public_settings() -> dict[str, Any]:
    """Reads the public branding document (issuer + audience for the JWT)."""
    try:
        response = requests.get(f"{AUTH_URL}/api/config/branding", timeout=5)
        response.raise_for_status()
        return response.json()
    except Exception as exc:  # pragma: no cover - only when auth server is down
        print(f"[flask] branding unavailable ({exc}); falling back to defaults")
        return {}


BRANDING = public_settings()
JWT_ISSUER = BRANDING.get("baseURL", AUTH_URL)
JWT_AUDIENCE = BRANDING.get("appName", "Acme ID")

# --------------------------------------------------------------------- *
# JWKS cache (thread-safe: Flask may serve several threads)
# --------------------------------------------------------------------- *

JWKS_URL = f"{AUTH_URL}/.well-known/jwks.json"
JWKS_TTL_SECONDS = 300

_jwks: dict[str, Any] | None = None
_jwks_fetched_at = 0.0
_jwks_lock = threading.Lock()


def get_jwks(force_refresh: bool = False) -> dict[str, Any]:
    """Returns the cached JWKS, re-fetching it when stale or forced."""
    global _jwks, _jwks_fetched_at
    with _jwks_lock:
        if (
            _jwks is None
            or force_refresh
            or time.monotonic() - _jwks_fetched_at > JWKS_TTL_SECONDS
        ):
            response = requests.get(JWKS_URL, timeout=5)
            response.raise_for_status()
            _jwks = response.json()
            _jwks_fetched_at = time.monotonic()
        return _jwks


def verify_bearer(token: str) -> dict[str, Any] | None:
    """Verifies an EdDSA JWT locally. Returns the payload or `None`."""
    try:
        kid = jwt.get_unverified_header(token).get("kid")
        document = get_jwks()
        jwk = next((key for key in document.get("keys", []) if key.get("kid") == kid), None)
        if jwk is None:
            document = get_jwks(force_refresh=True)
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


def session_user() -> dict[str, Any] | None:
    """Introspects the Better Auth session cookie against the auth server."""
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    try:
        response = requests.get(
            f"{AUTH_URL}/api/auth/get-session",
            headers={"Cookie": f"{SESSION_COOKIE}={token}", "Origin": AUTH_URL},
            timeout=5,
        )
        if response.status_code != 200:
            return None
        return (response.json() or {}).get("user") or None
    except Exception:
        return None


def public_user(user: dict[str, Any], verified_via: str) -> dict[str, Any]:
    """Normalises the user shape every example in this repo returns."""
    return {
        "id": user.get("id"),
        "email": user.get("email"),
        "phone": user.get("phoneNumber"),
        "roles": list(user.get("roles") or []),
        "name": user.get("name"),
        "emailVerified": bool(user.get("emailVerified")),
        "verifiedVia": verified_via,
    }


# --------------------------------------------------------------------- *
# Application
# --------------------------------------------------------------------- *

app = Flask(APP_NAME)


@app.after_request
def add_cors(response: Response) -> Response:
    origin = request.headers.get("Origin")
    if origin and origin.rstrip("/") in CORS_ORIGINS:
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Access-Control-Allow-Credentials"] = "true"
        response.headers["Vary"] = "Origin"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
    response.headers["Access-Control-Expose-Headers"] = "Authorization, Content-Type"
    return response


@app.errorhandler(404)
def not_found(error) -> tuple[dict[str, Any], int]:
    """Uniform JSON 404 so every example answers with the same contract."""
    return (
        {"error": "not_found", "message": request.path or "/"},
        404,
    )


@app.route("/health")
def health() -> tuple[dict[str, Any], int]:
    return {"status": "ok", "app": APP_NAME, "framework": "flask"}, 200


@app.route("/api/me")
def me() -> tuple[dict[str, Any], int]:
    authorization = request.headers.get("Authorization", "")
    user: dict[str, Any] | None = None
    verified_via = ""

    if authorization.lower().startswith("bearer "):
        user = verify_bearer(authorization[7:].strip())
        verified_via = "jwt"
    if user is None:
        user = session_user()
        verified_via = "session"
    if user is None:
        return {"error": "unauthorized", "message": "Missing or invalid credentials"}, 401
    return public_user(user, verified_via), 200


@app.route("/auth-ui.js")
def ui_bundle() -> Response | tuple[dict[str, str], int]:
    if not UI_BUNDLE.exists():
        return (
            {
                "error": "not_found",
                "message": f"Web Component bundle missing — run `npm run build:ui` first ({UI_BUNDLE}).",
            },
            404,
        )
    return Response(
        UI_BUNDLE.read_text(encoding="utf-8"),
        mimetype="text/javascript",
        headers={"Cache-Control": "no-cache"},
    )


@app.route("/demo.css")
def demo_css():
    return _static_response(STATIC_DIR / "demo.css", "text/css")


@app.route("/demo.js")
def demo_js():
    return _static_response(STATIC_DIR / "demo.js", "text/javascript")


@app.route("/sw.js")
def sw_js():
    return _static_response(SW_JS, "text/javascript")


@app.route("/sw-register.js")
def sw_register_js():
    return _static_response(SW_REGISTER_JS, "text/javascript")


@app.route("/")
def index() -> Response | tuple[dict[str, str], int]:
    if not DEMO_HTML.exists():
        return {"error": "not_found"}, 404
    return Response(DEMO_HTML.read_text(encoding="utf-8"), mimetype="text/html")


def main() -> None:  # pragma: no cover
    app.run(host="127.0.0.1", port=APP_PORT, debug=False, threaded=True)


if __name__ == "__main__":
    main()
