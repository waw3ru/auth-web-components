/**
 * Minimal HTTP client for the Better Auth REST API.
 *
 * Deliberately hand-rolled (instead of `better-auth/client`) so the bundle
 * stays framework-agnostic, small, and every network call is visible in the
 * source. All requests send `credentials: "include"` so the session cookie set
 * by the auth server is both stored and replayed.
 */

/** Error thrown for any non-2xx response from the auth API. */
export class AuthApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AuthApiError";
  }
}

/** Normalised, human-readable message for a failed API call. */
function messageFrom(payload: unknown, fallback: string): string {
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    if (typeof record.message === "string" && record.message) return record.message;
    if (typeof record.code === "string" && record.code) return record.code;
  }
  return fallback;
}

/** Thin wrapper around `fetch` bound to one auth server origin. */
export class AuthApi {
  /** @param baseUrl origin of the auth server, `""` for same-origin */
  constructor(readonly baseUrl: string) {}

  /** Joins the base URL with a path, tolerating trailing/leading slashes. */
  url(path: string): string {
    const base = this.baseUrl.replace(/\/+$/, "");
    const suffix = path.startsWith("/") ? path : `/${path}`;
    return `${base}${suffix}`;
  }

  /** Issues a JSON request and returns the parsed body. */
  async request<T = unknown>(
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    const headers = new Headers(init.headers);
    if (init.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    headers.set("Accept", "application/json");

    let response: Response;
    try {
      response = await fetch(this.url(path), {
        ...init,
        headers,
        credentials: "include",
        redirect: "manual",
      });
    } catch (error) {
      throw new AuthApiError(
        0,
        "NETWORK_ERROR",
        error instanceof Error ? error.message : "Network request failed",
      );
    }

    const text = await response.text();
    let payload: unknown = undefined;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = text;
      }
    }

    if (!response.ok) {
      const record = (payload ?? {}) as Record<string, unknown>;
      const code =
        typeof record.code === "string" && record.code
          ? record.code
          : `HTTP_${response.status}`;
      throw new AuthApiError(
        response.status,
        code,
        messageFrom(payload, `Request failed with status ${response.status}`),
      );
    }
    return payload as T;
  }

  /** `GET` helper. */
  get<T = unknown>(path: string): Promise<T> {
    return this.request<T>(path, { method: "GET" });
  }

  /** `POST` helper with a JSON body. */
  post<T = unknown>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, {
      method: "POST",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
}

/** Result of `POST /sign-in/email`. */
export interface SignInEmailResponse {
  token?: string;
  user?: Record<string, unknown>;
  /** Present when the account has MFA enabled — a challenge must follow. */
  twoFactorRedirect?: boolean;
}

/** Result of `GET /get-session`. */
export interface SessionResponse {
  session?: Record<string, unknown> & { userId?: string };
  user?: Record<string, unknown> & { id?: string; email?: string };
}
