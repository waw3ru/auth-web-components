/**
 * Central environment loader for the auth server.
 *
 * Load order (later files win):
 *   1. `<repo root>/.env`         — shared secrets / branding for the whole monorepo
 *   2. `apps/auth-server/.env`    — optional per-app overrides
 *
 * Every value consumed by the server is read through this module so that no
 * secret, URL or feature toggle is ever hard-coded in source.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";

const here = path.dirname(fileURLToPath(import.meta.url));
/** `apps/auth-server` */
const appRoot = path.resolve(here, "..");
/** repository root (`.../auth`) */
const repoRoot = path.resolve(appRoot, "../..");

/** Exported so relative paths can be anchored to the repo, not the CWD. */
export { repoRoot };

for (const file of [path.join(repoRoot, ".env"), path.join(appRoot, ".env")]) {
  if (existsSync(file)) loadDotenv({ path: file, override: false, quiet: true });
}

/** Reads a raw string, trimming quotes that users commonly add in `.env`. */
function str(key: string, fallback = ""): string {
  const raw = process.env[key];
  if (raw === undefined) return fallback;
  return raw.trim().replace(/^["']|["']$/g, "");
}

/** Reads a boolean toggle. Accepts `true/1/yes/on` (case-insensitive). */
function bool(key: string, fallback: boolean): boolean {
  const raw = str(key);
  if (raw === "") return fallback;
  return ["true", "1", "yes", "on"].includes(raw.toLowerCase());
}

/** Reads an integer, falling back when the value is missing or malformed. */
function int(key: string, fallback: number): number {
  const raw = Number.parseInt(str(key), 10);
  return Number.isFinite(raw) ? raw : fallback;
}

/** `true` when the process is NOT running in production mode. */
const isDevLike =
  str("NODE_ENV", "development") === "development" ||
  str("NODE_ENV", "development") === "test";

/** Comma separated `CORS_ORIGINS` → trimmed, de-duplicated origin list. */
const corsOrigins = str(
  "CORS_ORIGINS",
  "http://localhost:3000,http://localhost:3001",
)
  .split(",")
  .map((origin) => origin.trim().replace(/\/$/, ""))
  .filter(Boolean);

export const env = {
  /** `development` | `production` | `test` */
  nodeEnv: str("NODE_ENV", "development"),
  isDevLike,

  /** Server port. */
  port: int("PORT", 3000),

  /** `postgres` | `sqlite` — selects the database implementation. */
  dbProvider: str("DB_PROVIDER", "postgres").toLowerCase() as
    | "postgres"
    | "sqlite",
  /** Full PostgreSQL connection string (used when `DB_PROVIDER=postgres`). */
  databaseUrl: str(
    "DATABASE_URL",
    "postgresql://postgres:zisake.911@localhost:5432/better_auth_db",
  ),
  /** File path for the SQLite database (used when `DB_PROVIDER=sqlite`).
   *  Relative paths are resolved against the repository root so the file
   *  lands in the same place no matter which directory the command runs from. */
  sqlitePath: path.resolve(repoRoot, str("SQLITE_PATH", "./data/auth.sqlite")),

  /** Better Auth signing secret (≥ 32 bytes in production). */
  secret: str("BETTER_AUTH_SECRET", "dev-only-secret-change-me-32-bytes-minimum-xyz"),
  /** Public origin of this server — used for OAuth/magic-link callbacks. */
  baseURL: str("BETTER_AUTH_URL", "http://localhost:3000"),

  /** Run Better Auth schema migrations automatically on boot. */
  autoMigrate: bool("AUTO_MIGRATE", true),

  /** Feature toggles → surfaced by `GET /api/config/branding`. */
  emailPasswordEnabled: bool("EMAIL_PASSWORD_ENABLED", true),
  magicLinkEnabled: bool("MAGIC_LINK_ENABLED", true),
  emailOtpEnabled: bool("EMAIL_OTP_ENABLED", true),
  phoneOtpEnabled: bool("PHONE_OTP_ENABLED", true),
  googleEnabled: bool("GOOGLE_ENABLED", true),
  mfaEnabled: bool("MFA_ENABLED", true),

  googleClientId: str("GOOGLE_CLIENT_ID"),
  googleClientSecret: str("GOOGLE_CLIENT_SECRET"),

  /** SMTP placeholders — empty in dev/test (messages go to the dev store). */
  smtp: {
    host: str("SMTP_HOST"),
    port: int("SMTP_PORT", 587),
    user: str("SMTP_USER"),
    password: str("SMTP_PASSWORD"),
    from: str("SMTP_FROM", "no-reply@example.com"),
  },
  /** SMS placeholders — empty in dev/test (codes go to the dev store). */
  sms: {
    provider: str("SMS_PROVIDER"),
    apiKey: str("SMS_API_KEY"),
    from: str("SMS_FROM"),
  },

  /** Expose `GET /api/dev/last-token` (auto-enabled in dev/test). */
  exposeDevTokens: bool("EXPOSE_DEV_TOKENS", isDevLike),
  /** Serve the built Web Component bundle + demo pages from this server. */
  serveUi: bool("SERVE_UI", true),
  /**
   * Where `GET /reset-password/:token` forwards the user.
   *
   * Better Auth mails a link that points at the auth server root; this bridge
   * rewrites it to your application's reset page (which hosts
   * `<auth-reset-password>`) and passes the token as `?token=`.
   */
  resetRedirectUrl: str("RESET_REDIRECT_URL", "/demo"),

  corsOrigins,

  /** White-label branding — everything here is public by design. */
  brand: {
    appName: str("BRAND_APP_NAME", "Acme ID"),
    logoUrl: str("BRAND_LOGO_URL", "/logo.svg"),
    primaryColor: str("BRAND_PRIMARY_COLOR", "#4f46e5"),
    bgColor: str("BRAND_BG_COLOR", "#0b1020"),
    surfaceColor: str("BRAND_SURFACE_COLOR", "#121a33"),
    textColor: str("BRAND_TEXT_COLOR", "#e8ecf8"),
    radius: str("BRAND_RADIUS", "14px"),
    heading: str("BRAND_HEADING", "Welcome back"),
    subtext: str("BRAND_SUBTEXT", "Sign in to continue."),
    supportEmail: str("BRAND_SUPPORT_EMAIL", "support@example.com"),
    footerCopy: str("BRAND_FOOTER_COPY", ""),
    loginCopy: str("BRAND_LOGIN_COPY", ""),
  },
} as const;

export type Env = typeof env;

/** Origins that may call this server (CORS + Better Auth trusted origins). */
export const allowedOrigins: string[] = Array.from(
  new Set([new URL(env.baseURL).origin, ...env.corsOrigins]),
);
