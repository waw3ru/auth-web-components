/**
 * Runtime adapters — the same `handleRequest` mounted on Node's `http` module
 * and on Bun's native server. The active runtime is detected at start-up.
 */
import http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthLike } from "./app.js";
import { handleRequest } from "./app.js";
import { env } from "./env.js";

/** `true` when running under Bun. */
const isBun =
  typeof globalThis !== "undefined" &&
  typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";

/** Converts a Node request into a WHATWG `Request` (streaming body). */
async function toWebRequest(req: IncomingMessage): Promise<Request> {
  const host = req.headers.host ?? `localhost:${env.port}`;
  const url = `http://${host}${req.url ?? "/"}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) value.forEach((v) => headers.append(key, v));
    else headers.set(key, value);
  }
  const method = (req.method ?? "GET").toUpperCase();
  const body =
    method === "GET" || method === "HEAD" || method === "OPTIONS"
      ? undefined
      : // Node streams are valid ReadableStream bodies when duplex is set.
        (req as unknown as ReadableStream<Uint8Array>);
  return new Request(url, {
    method,
    headers,
    body,
    ...(body ? { duplex: "half" } : {}),
  });
}

/** Writes a WHATWG `Response` back onto a Node response object. */
async function writeWebResponse(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    // `set-cookie` must be appended, not overwritten.
    if (key.toLowerCase() === "set-cookie") {
      const cookies = response.headers.getSetCookie?.() ?? [value];
      cookies.forEach((cookie) => res.appendHeader("set-cookie", cookie));
    } else {
      res.setHeader(key, value);
    }
  });
  if (!response.body) {
    res.end();
    return;
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  res.end(buffer);
}

/** Starts the HTTP server on Node (`tsx` / `node`). */
export function startNodeServer(auth: AuthLike): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        const request = await toWebRequest(req);
        const response = await handleRequest(request, auth);
        await writeWebResponse(res, response);
      } catch (error) {
        console.error("[auth-server] request failed:", error);
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
        }
        res.end(JSON.stringify({ error: "internal_error" }));
      }
    })();
  });
  return new Promise((resolve) => {
    server.listen(env.port, () => resolve(server));
  });
}

/** Starts the HTTP server on Bun (`bun src/index.ts`). */
export function startBunServer(auth: AuthLike): void {
  const bun = (globalThis as unknown as {
    Bun: {
      serve: (options: {
        port: number;
        fetch: (request: Request) => Promise<Response>;
      }) => unknown;
    };
  }).Bun;
  bun.serve({
    port: env.port,
    fetch: (request) => handleRequest(request, auth),
  });
}

/** Boots whichever server matches the current runtime. */
export async function startServer(auth: AuthLike): Promise<void> {
  if (isBun) {
    startBunServer(auth);
    console.log(`[auth-server] listening on ${env.baseURL} (bun)`);
    return;
  }
  const server = await startNodeServer(auth);
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : env.port;
  console.log(`[auth-server] listening on http://localhost:${port} (node)`);
}
