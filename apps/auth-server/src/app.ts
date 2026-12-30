/**
 * HTTP front-controller for the auth server.
 *
 * One `fetch(Request) → Response` function routes every request:
 *
 *   OPTIONS  *                        → CORS preflight
 *   GET      /health                  → liveness probe (public)
 *   GET      /api/config/branding     → white-label settings (public)
 *   GET      /api/dev/last-token      → dev/test credential store
 *   GET      /ui/* , /logo.svg , /sw.js , /sw-register.js , / , /demo → static UI bundle + demo pages
 *   *        /api/auth/*              → Better Auth handler
 *
 * The same function is mounted by the Node adapter (`node:http`) and by Bun
 * (`Bun.serve`), so behaviour is identical on both runtimes.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { allowedOrigins, env } from "./env.js";
import { getBrandingConfig } from "./branding.js";
import { devTokenEndpointEnabled, getLatestToken } from "./delivery.js";
import { renderDemoPage, renderIndexPage, renderLogoSvg } from "./pages.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
const uiDistDir = path.join(repoRoot, "packages/auth-ui/dist");
const staticDir = path.join(repoRoot, "apps/auth-server/static");

/** Reads a repo file as UTF-8, or `null` when it does not exist. */
async function readRepoFile(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

/** `true` when the request Origin may be echoed back with credentials. */
function originAllowed(origin: string | null): boolean {
  return origin !== null && allowedOrigins.includes(origin.replace(/\/$/, ""));
}

/** Applies CORS headers to any response (mutates `headers` in place). */
function applyCors(headers: Headers, request: Request): void {
  const origin = request.headers.get("origin");
  if (origin && originAllowed(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.append("Vary", "Origin");
  }
  headers.set(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  );
  headers.set(
    "Access-Control-Allow-Headers",
    request.headers.get("access-control-request-headers") ??
      "Content-Type, Authorization, X-Requested-With",
  );
  // `set-auth-jwt` carries a short-lived JWT on every `get-session` response —
  // non-JS backends read it, so browsers must be allowed to expose it.
  headers.set(
    "Access-Control-Expose-Headers",
    "set-auth-jwt, Authorization, Content-Type",
  );
  headers.set("Access-Control-Max-Age", "86400");
}

/** Convenience: JSON response with the standard headers applied. */
function json(request: Request, status: number, body: unknown): Response {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8" });
  headers.set("Cache-Control", "no-store");
  applyCors(headers, request);
  return new Response(JSON.stringify(body, null, 2), { status, headers });
}

/** Convenience: text/HTML response. */
function text(
  request: Request,
  status: number,
  body: string,
  contentType: string,
  extraHeaders: Record<string, string> = {},
): Response {
  const headers = new Headers({ "Content-Type": contentType });
  for (const [k, v] of Object.entries(extraHeaders)) headers.set(k, v);
  applyCors(headers, request);
  return new Response(body, { status, headers });
}

/**
 * Resolves a `/ui/...` request to a file inside `packages/auth-ui/dist`.
 * Returns `null` for path traversal attempts or missing files.
 */
async function readUiAsset(urlPath: string): Promise<string | null> {
  const rel = urlPath.replace(/^\/ui\//, "");
  const resolved = path.resolve(uiDistDir, rel);
  // Defence in depth: never escape the dist directory.
  if (!resolved.startsWith(uiDistDir + path.sep)) return null;
  try {
    return await readFile(resolved, "utf8");
  } catch {
    return null;
  }
}

/** MIME type for the few static extensions we serve. */
function mimeType(filePath: string): string {
  if (filePath.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  if (filePath.endsWith(".map")) return "application/json; charset=utf-8";
  if (filePath.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

/**
 * Structural view of the Better Auth instance we need.
 *
 * Declared locally (instead of importing the generic `Auth` type) so concrete
 * plugin-infused instances remain assignable without widening gymnastics.
 */
export interface AuthLike {
  handler: (request: Request) => Promise<Response> | Response;
}

/**
 * Main entry point — safe to call from any HTTP runtime.
 */
export async function handleRequest(
  request: Request,
  auth: AuthLike,
): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;

  // ---- CORS preflight ---------------------------------------------------
  if (request.method === "OPTIONS") {
    const headers = new Headers();
    applyCors(headers, request);
    return new Response(null, { status: 204, headers });
  }

  try {
    // ---- Public, non-auth routes ---------------------------------------
    if (pathname === "/health") {
      return json(request, 200, {
        status: "ok",
        provider: env.dbProvider,
        nodeEnv: env.nodeEnv,
        uptimeSeconds: Math.round(process.uptime()),
      });
    }

    if (pathname === "/api/config/branding") {
      return json(request, 200, getBrandingConfig());
    }

    if (pathname === "/api/dev/last-token") {
      if (!devTokenEndpointEnabled()) {
        return json(request, 404, {
          error: "not_found",
          message: "The dev token endpoint is disabled (set EXPOSE_DEV_TOKENS=true).",
        });
      }
      const identifier = url.searchParams.get("identifier");
      if (!identifier) {
        return json(request, 400, {
          error: "bad_request",
          message: "Query parameter `identifier` is required (email or phone number).",
        });
      }
      const record = getLatestToken(identifier);
      if (!record) {
        return json(request, 404, {
          error: "not_found",
          message: `No credential has been delivered for "${identifier}" yet.`,
        });
      }
      return json(request, 200, record);
    }

    // ---- Static UI bundle + demo pages ----------------------------------
    if (env.serveUi) {
      if (pathname === "/logo.svg") {
        return text(request, 200, renderLogoSvg(), "image/svg+xml");
      }
      if (pathname === "/" || pathname === "/index.html") {
        return text(request, 200, renderIndexPage(), "text/html; charset=utf-8");
      }
      if (pathname === "/demo") {
        return text(request, 200, renderDemoPage(), "text/html; charset=utf-8");
      }
      if (pathname.startsWith("/ui/")) {
        const asset = await readUiAsset(pathname);
        if (asset === null) {
          return json(request, 404, {
            error: "not_found",
            message: `UI bundle not found — run \`npm run build:ui\` first (${pathname}).`,
          });
        }
        return text(request, 200, asset, mimeType(pathname), {
          "Cache-Control": "no-cache",
        });
      }
      // Demo page assets (CSS compiled from SCSS, behaviour, service worker).
      const staticRoutes: Record<string, { file: string; type: string }> = {
        "/demo.css": { file: path.join(staticDir, "demo.css"), type: "text/css; charset=utf-8" },
        "/demo.js": { file: path.join(staticDir, "demo.js"), type: "text/javascript; charset=utf-8" },
        "/sw.js": { file: path.join(uiDistDir, "sw.js"), type: "text/javascript; charset=utf-8" },
        "/sw-register.js": {
          file: path.join(uiDistDir, "sw-register.js"),
          type: "text/javascript; charset=utf-8",
        },
      };
      const staticRoute = staticRoutes[pathname];
      if (staticRoute) {
        const asset = await readRepoFile(staticRoute.file);
        if (asset === null) {
          return json(request, 404, {
            error: "not_found",
            message: `Static asset missing — run \`npm run build:demos\` / \`npm run build:ui\` first (${pathname}).`,
          });
        }
        return text(request, 200, asset, staticRoute.type, {
          "Cache-Control": "no-cache",
        });
      }
    }

    // ---- Better Auth ----------------------------------------------------
    if (pathname === "/api/auth" || pathname.startsWith("/api/auth/")) {
      const response = await auth.handler(request);
      // Clone so we can inject CORS headers without assuming the auth handler
      // already set them (Better Auth does not add CORS headers itself).
      const headers = new Headers(response.headers);
      applyCors(headers, request);
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }

    // JWKS lives under the Better Auth base path (`/api/auth/...`), but the
    // OIDC convention — and what the Python/Go examples hard-code — is the
    // root-level `/.well-known/jwks.json`. Proxy it so both URLs work.
    if (pathname === "/.well-known/jwks.json") {
      const proxied = new Request(
        new URL(`/api/auth/.well-known/jwks.json`, request.url).toString(),
        { method: "GET", headers: request.headers },
      );
      const response = await auth.handler(proxied);
      const headers = new Headers(response.headers);
      applyCors(headers, request);
      headers.set("Cache-Control", "public, max-age=60");
      return new Response(response.body, { status: response.status, headers });
    }

    return json(request, 404, { error: "not_found", message: `No route for ${pathname}` });
  } catch (error) {
    console.error("[auth-server] unhandled error:", error);
    return json(request, 500, {
      error: "internal_error",
      message: error instanceof Error ? error.message : "Unexpected server error",
    });
  }
}
