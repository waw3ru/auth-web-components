/**
 * White-label branding loader.
 *
 * Every component calls {@link loadBranding} once per `base-url`. The response
 * of `GET /api/config/branding` is cached in-memory so mounting four
 * components on one page produces a single request.
 */
import { AuthApi } from "./api.js";

/** Shape returned by the auth server's branding endpoint. */
export interface BrandingConfig {
  appName: string;
  logoUrl: string;
  colors: {
    primary: string;
    bg: string;
    surface: string;
    text: string;
  };
  radius: string;
  heading: string;
  subtext: string;
  loginCopy: string;
  supportEmail: string;
  footerCopy: string;
  authMethods: {
    emailPassword: boolean;
    magicLink: boolean;
    emailOtp: boolean;
    phoneOtp: boolean;
    google: boolean;
    mfa: boolean;
  };
  baseURL: string;
  basePath: string;
}

/** `<base-url>` values already resolved (keyed by normalized origin). */
const cache = new Map<string, Promise<BrandingConfig | null>>();

/** Normalises a base URL so `http://x` and `http://x/` share one cache entry. */
function keyFor(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

/**
 * Fetches branding, returning `null` when the endpoint is absent or the
 * component is used offline — callers then fall back to their own attributes
 * and the built-in design tokens.
 */
export function loadBranding(baseUrl: string): Promise<BrandingConfig | null> {
  const key = keyFor(baseUrl);
  const existing = cache.get(key);
  if (existing) return existing;

  const promise = new AuthApi(baseUrl)
    .get<BrandingConfig>("/api/config/branding")
    .catch(() => null);
  cache.set(key, promise);
  return promise;
}

/** Clears the cache — intended for tests. */
export function clearBrandingCache(): void {
  cache.clear();
}
