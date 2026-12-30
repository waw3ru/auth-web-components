/**
 * Example protected API + demo frontend for Node.js **and** Bun.
 *
 * Routes
 *   GET /health    public liveness probe
 *   GET /api/me    protected — requires a Better Auth session cookie **or**
 *                  `Authorization: Bearer <jwt>`; returns 401 otherwise
 *   GET /          demo page mounting the white-labeled Web Components
 *   GET /auth-ui.js  the built Web Component bundle (copied from the package)
 *
 * Session resolution order:
 *   1. `Authorization: Bearer <jwt>` → verified **locally** against the auth
 *      server's JWKS (`/.well-known/jwks.json`) — no network hop per request.
 *   2. session cookie → `auth.api.getSession()` (Better Auth's native lookup).
 */
import http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { getAuth } from "@auth/server/auth";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");

/** Port this example listens on (independent of the auth server). */
const PORT = Number(process.env.APP_PORT ?? 3001);
/** Origin of the Better Auth server this app trusts. */
const AUTH_URL = (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(
  /\/+$/,
  "",
);
/** Origins allowed to call this example's API from a browser. */
const CORS_ORIGINS = (process.env.CORS_ORIGINS ?? "http://localhost:3000,http://localhost:3001")
  .split(",")
  .map((o) => o.trim().replace(/\/$/, ""))
  .filter(Boolean);

const auth = await getAuth();

/** Remote JWKS — fetched once and cached by `jose`. */
const jwks = createRemoteJWKSet(new URL(`${AUTH_URL}/.well-known/jwks.json`));

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

/** Applies permissive-but-allow-listed CORS headers. */
function applyCors(res: ServerResponse, req: IncomingMessage): void {
  const origin = req.headers.origin;
  if (origin && CORS_ORIGINS.includes(origin.replace(/\/$/, ""))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

/** Writes a JSON response. */
function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  req: IncomingMessage,
): void {
  applyCors(res, req);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body, null, 2));
}

/** Normalises the `user` record returned to clients. */
function toPublicUser(
  user: Record<string, unknown> & { id: string; email?: string | null },
  via: "jwt" | "session",
) {
  return {
    id: user.id,
    email: user.email ?? null,
    // Phone numbers exist only when the phoneNumber plugin is enabled.
    phone: (user.phoneNumber as string | null) ?? null,
    // Roles come from the admin plugin / `user.additionalFields` when enabled;
    // the base schema has no role column, so an empty list is the default.
    roles: Array.isArray(user.roles) ? (user.roles as string[]) : [],
    name: (user.name as string | null) ?? null,
    emailVerified: Boolean(user.emailVerified),
    /** Which mechanism authenticated this request — handy in the demo UI. */
    verifiedVia: via,
  };
}

/**
 * Resolves the caller's identity.
 *
 * Returns `{ user, via }` when authenticated, or `null` when the request
 * carries no usable credential (caller must answer 401).
 */
async function resolveUser(
  req: IncomingMessage,
): Promise<{ user: ReturnType<typeof toPublicUser>; via: "jwt" | "session" } | null> {
  const authorization = req.headers.authorization;

  // 1) Bearer JWT verified locally against the auth server's JWKS.
  if (authorization?.toLowerCase().startsWith("bearer ")) {
    const token = authorization.slice(7).trim();
    try {
      const { payload } = await jwtVerify(token, jwks, {
        issuer: AUTH_URL,
        // `audience` matches `jwt({ jwt: { audience } })` on the auth server.
        audience: process.env.BRAND_APP_NAME ?? "Acme ID",
      });
      const sub = typeof payload.sub === "string" ? payload.sub : "";
      if (!sub) return null;
      // The JWT payload carries the user fields Better Auth embeds by default.
      return {
        user: toPublicUser(
          { ...(payload as Record<string, unknown>), id: sub } as never,
          "jwt",
        ),
        via: "jwt",
      };
    } catch {
      // Fall through: an invalid/absent JWT may still be accompanied by a
      // valid session cookie, so we do not short-circuit on failure.
    }
  }

  // 2) Session cookie via Better Auth's native API.
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) value.forEach((v) => headers.append(key, v));
    else headers.set(key, value);
  }
  const session = await auth.api.getSession({ headers });
  if (!session?.user) return null;
  return {
    user: toPublicUser(session.user as never, "session"),
    via: "session",
  };
}

/* ------------------------------------------------------------------ *
 * Static assets
 * ------------------------------------------------------------------ */

const demoHtmlPath = path.join(here, "demo.html");
const uiBundlePath = path.join(repoRoot, "packages/auth-ui/dist/auth-ui.js");
const demoStaticDir = path.join(repoRoot, "examples/node-bun-app/static");
const swPath = path.join(repoRoot, "packages/auth-ui/dist/sw.js");
const swRegisterPath = path.join(
  repoRoot,
  "packages/auth-ui/dist/sw-register.js",
);

/** Serves a text asset with CORS headers, or a JSON 404 when missing. */
async function serveAsset(
  res: ServerResponse,
  req: IncomingMessage,
  filePath: string,
  contentType: string,
): Promise<void> {
  const body = await readSafe(filePath);
  if (body === null) {
    sendJson(res, 404, { error: "not_found", message: filePath }, req);
    return;
  }
  applyCors(res, req);
  res.statusCode = 200;
  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "no-cache");
  res.end(body);
}

async function readSafe(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * Server
 * ------------------------------------------------------------------ */

const server = http.createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    const { pathname } = url;

    if (req.method === "OPTIONS") {
      applyCors(res, req);
      res.statusCode = 204;
      res.end();
      return;
    }

    try {
      if (pathname === "/health") {
        sendJson(res, 200, { status: "ok", app: "node-bun-app" }, req);
        return;
      }

      if (pathname === "/api/me") {
        const result = await resolveUser(req);
        if (!result) {
          sendJson(
            res,
            401,
            { error: "unauthorized", message: "Missing or invalid credentials" },
            req,
          );
          return;
        }
        sendJson(res, 200, result.user, req);
        return;
      }

      if (pathname === "/auth-ui.js") {
        const bundle = await readSafe(uiBundlePath);
        if (bundle === null) {
          sendJson(
            res,
            404,
            {
              error: "not_found",
              message: "Web Component bundle missing — run `npm run build:ui`.",
            },
            req,
          );
          return;
        }
        applyCors(res, req);
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/javascript; charset=utf-8");
        res.end(bundle);
        return;
      }

      // Demo page assets: stylesheet (compiled from SCSS), behaviour, SW.
      if (pathname === "/demo.css") {
        await serveAsset(res, req, path.join(demoStaticDir, "demo.css"), "text/css; charset=utf-8");
        return;
      }
      if (pathname === "/demo.js") {
        await serveAsset(res, req, path.join(demoStaticDir, "demo.js"), "text/javascript; charset=utf-8");
        return;
      }
      if (pathname === "/sw.js") {
        await serveAsset(res, req, swPath, "text/javascript; charset=utf-8");
        return;
      }
      if (pathname === "/sw-register.js") {
        await serveAsset(res, req, swRegisterPath, "text/javascript; charset=utf-8");
        return;
      }

      if (pathname === "/" || pathname === "/index.html") {
        const html = await readSafe(demoHtmlPath);
        if (html === null) {
          sendJson(res, 404, { error: "not_found" }, req);
          return;
        }
        applyCors(res, req);
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(html);
        return;
      }

      sendJson(res, 404, { error: "not_found", message: pathname }, req);
    } catch (error) {
      console.error("[node-bun-app] error:", error);
      sendJson(
        res,
        500,
        { error: "internal_error", message: error instanceof Error ? error.message : "error" },
        req,
      );
    }
  })();
});

server.listen(PORT, () => {
  console.log(`[node-bun-app] listening on http://localhost:${PORT}`);
  console.log(`[node-bun-app] auth server  → ${AUTH_URL}`);
  console.log(`[node-bun-app] demo page    → http://localhost:${PORT}/`);
});
